// =============================================================================
// FILE: app/(tabs)/_layout.tsx
//
// What this file does (in simple words):
// This file builds and controls the 5-tab bottom navigation bar of the app:
// Quotes, Chart, Trade, History, and Settings.
//
// Main jobs handled here:
// 1. Instant Tab Switching (`FastTabBarButton` & `FastTabVisualItem`):
//    Reacts on raw finger touch-down (`onTouchStart`) before finger release,
//    flips the active/inactive icon & label layers natively (`setNativeProps`),
//    reveals the already-mounted destination screen immediately, and then lets
//    React Navigation commit the route change on the next frame.
// 2. Live Trade Floating P/L Badge (`TradeTabFloatingPnl`):
//    Just like MetaTrader 5, when the user has open positions, the "Trade" tab
//    label dynamically shows live floating profit/loss in green or red instead
//    of the static word "Trade".
// 3. Retained Overlay & Portal Hosts:
//    Pre-mounts shared popups and sheets (Global ActionSheet, Quotes symbol
//    action sheet, Chart symbol picker, and Chart quick-trade sheet/receipts)
//    alongside the tabs so they open on the very first frame without lag.
// 4. Automatic Overlay Cleanup on Navigation:
//    Watches the active URL `pathname` and automatically closes any lingering
//    retained sheets or overlays whenever the user switches tabs or routes.
// 5. Anonymous Chart History Prefetch:
//    Quietly prefetches initial candlestick history for logged-out/guest users
//    in idle time so the Chart tab already has data when first tapped.
// =============================================================================

// Import vector icon sets used to draw the bottom tab icons (Ionicons for most tabs, lightweight SVG CandlestickChartIcon for Chart).
import Ionicons from '@expo/vector-icons/Ionicons';
import { CandlestickChartIcon } from '../../src/ui/components/CandlestickChartIcon';

// Import the TypeScript prop type for a custom bottom-tab-bar button from React Navigation.
import type { BottomTabBarButtonProps } from '@react-navigation/bottom-tabs';

// Import navigation action helpers and types for our sidebar-to-tab bridge.
import { CommonActions, type NavigationHelpers, type ParamListBase } from '@react-navigation/native';

// Import React Navigation's low-level pressable button wrapper used inside tab bars.
import { PlatformPressable } from '@react-navigation/elements';

// Import `usePathname` from Expo Router to read the current active route URL path (e.g., `/quotes`, `/chart`).
import { usePathname } from 'expo-router';

// Import core React hooks and types for memoization, callbacks, context, effects, refs, state, and external store subscriptions.
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

// Import core React Native primitives for platform detection, layout boxes, styles, text, screen dimensions, and touch events.
import { AppState, Platform, View, StyleSheet, Text, useWindowDimensions, type GestureResponderEvent } from 'react-native';

// Import the safe-area hook to read device notch/home-indicator insets (top, bottom, left, right).
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  IosLiquidGlassTabSlotHighlightContext,
} from '../../src/ui/navigation/iosLiquidGlassHighlightContext';
import { IosNativeLiquidGlassTabs } from '../../src/ui/navigation/IosNativeLiquidGlassTabs';
import { loadIosNativeLiquidGlassTabsRuntime } from '../../src/ui/navigation/iosNativeTabsRuntime';

// Import the global UI state store (manages action sheets, fullscreen chart mode, search mode, keyboard lift, etc.).
import { useUIState } from '../../src/state/uiState';

// Import the reusable bottom ActionSheet modal component.
import { ActionSheet } from '../../src/ui/components/ActionSheet';

// Import the theme priority context and current theme mode hook ('dark' | 'light').
import { ThemeModeRenderPriorityContext, useThemeMode } from '../../src/state/themeMode';

// Import the dark (`GDark`) and light (`GLight`) design token palettes.
import { GDark, GLight } from '../../src/ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, LINE_HEIGHT, TEXT_METRICS } from '../../src/ui/theme/typography';

// Import the translation hook `t(...)` to display localized tab titles (Quotes, Chart, Trade, History, Settings).
import { useTranslation } from '../../src/i18n/useTranslation';

// Import the helper that pre-warms frequently opened action routes in the background after mount.
import { warmActionRoutes } from '../../src/utils/actionRouteWarmup';

// Import layout constants and responsive height/padding calculators for the bottom tab bar in portrait and landscape.
import { BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER, resolveBottomTabBarLayout } from '../../src/ui/layout/bottomTabBar';

// Import the registrars that let the slide-out left Sidebar Drawer switch and preload bottom tabs directly.
import {
  // Registers a callback function that the Sidebar Drawer calls when a user taps one of the 5 main tab items.
  registerSidebarTabNavigationHandler,

  // Registers a callback that lets the Sidebar Drawer pre-mount a lazy Android tab offscreen once open.
  registerSidebarTabPreloadHandler,

  // TypeScript type representing a valid tab path mounted in the sidebar (e.g., '/quotes', '/chart').
  type SidebarMountedTabPath,
} from '../../src/ui/components/sidebarDrawerController';

// Import controllers to read or hide retained sidebar destinations (like Accounts, Journal, About) when routes change.
import {
  // Function to hide any currently visible retained sidebar destination overlay.
  hideSidebarDestination,

  // External store controller holding the current state of the retained sidebar destination host.
  sidebarDestinationController,
} from '../../src/ui/components/sidebarDestinationHostController';

// Import helper to hide the retained Chart Settings overlay when leaving the Chart tab.
import { hideChartSettingsHost } from '../../src/features/chart/chartSettingsHostController';

// Import helper to hide nested Chart configuration overlays (Colors, Price Source, Calculator) on navigation.
import { hideChartConfigDestination } from '../../src/features/chart/chartConfigDestinationController';

// Import helper to hide retained legal/About detail screens (Privacy Policy, Contact) on navigation.
import { hideAboutDetailDestination } from '../../src/features/settings/aboutDetailDestinationController';

// Import helper to hide the retained History date-filter sheet on navigation.
import { hideHistoryFilterHost } from '../../src/features/history/historyFilterHostController';

// Import controller and hide helper for the retained Trade position action sheet (Close / Modify Position).
import {
  // Function to close the retained Trade position action sheet when navigating away.
  hideTradePositionActionHost,

  // External store controller used to check if the Trade position action sheet is currently visible.
  tradePositionActionHostController,
} from '../../src/features/trade/tradePositionActionHostController';

// Import the live floating P/L label component and its context provider for the "Trade" tab button.
import { TradeTabFloatingPnl, TradeTabFloatingPnlProvider } from '../../src/features/trade/TradeTabFloatingPnl';

// Import the dedicated action sheet host (Android renders a lightweight translucent frosted surface with zero render-effect FBO cost).
import {
  QuotesSymbolActionSheetHost,
  hideQuotesSymbolActionSheet,
} from '../../src/features/quotes/QuotesSymbolActionSheet';
import { hideQuotesAddSymbolHost } from '../../src/features/quotes/quotesAddSymbolHostController';

// Import the dedicated retained host for the Chart tab's symbol picker bottom sheet.
import { ChartSymbolPickerSheetHost } from '../../src/features/chart/components/ChartSymbolPickerSheet';

// Import helper to close the Chart symbol picker sheet whenever the route changes.
import { hideChartSymbolPickerSheet } from '../../src/features/chart/chartSymbolPickerSheetController';

// Import the persisted user preferences store (selected chart symbol, timeframe, login state, hydration flag).
import { useUserPreferences } from '../../src/state/userPreferences';

// Import the helper that prefetches historical candle bars for a given symbol and timeframe into React Query cache.
import { prefetchChartSelectionHistory } from '../../src/utils/navigationPrefetch';
import { preloadChartScreenModule } from '../../src/features/chart/ChartScreen';
import {
  getChartSurfacePrewarmRequest,
  notifyChartSurfacePrefetchReady,
  requestChartSurfacePrewarm,
} from '../../src/features/chart/chartSurfacePrewarmController';
import { useAppForeground } from '../../src/hooks/useAppForeground';
import {
  captureActiveBrokerSession,
  subscribeActiveBrokerSession,
} from '../../src/state/activeBrokerSession';

// Import the idle-work scheduler so non-urgent prefetch tasks run only after animations and frame paints finish.
import { scheduleIdleWork } from '../../src/utils/startupScheduler';
import { scheduleAfterVisualFrame } from '../../src/utils/afterVisualFrame';

// Import the app interaction lifecycle utility (tracks foreground state and gesture epochs).
import { interactionLifecycle } from '../../src/utils/interactionLifecycle';

// Import startup gate helpers so background network prefetching waits until initial startup rendering is complete.
import { isStartupBackgroundWorkAllowed, subscribeStartupBackgroundWork } from '../../src/utils/startupWorkGate';
import {
  hasConfirmedHighRamDevice,
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../src/utils/devicePerformanceTier';

// Import the portal provider and hosts for the Chart screen's inline trade sheet and trade execution feedback dialogs.
import {
  // Renders trade execution receipts and result dialogs above the chart trade sheet.
  ChartTradeFeedbackPortalHost,

  // Renders the interactive Chart trade bottom sheet above the tab bar.
  ChartTradeSheetPortalHost,

  // Context provider that connects ChartScreen trade controls to the root portal hosts.
  ChartTradeSheetPortalProvider,

  // Boolean visibility selector used on iOS to conceal the floating Liquid Glass menubar while the Chart SL/TP sheet is open.
  useIsChartTradeSheetPortalVisible,
} from '../../src/ui/navigation/ChartTradeSheetPortal';

// Import our custom high-speed bottom tab navigator (`FastTabs`, aliased as `Tabs`).
import { FastTabs as Tabs } from '../../src/ui/navigation/FastTabNavigator';
import { preloadFastTabRoute } from '../../src/ui/navigation/FastTabNavigator';

// Import the gesture gate factory that prevents a single tap from firing twice (once on touch-start and once on release).
import { createBottomTabPressGate } from '../../src/ui/navigation/bottomTabPressGate';

// Import the helper and context that commit a tab switch to React Navigation using live navigator state.
import { commitFastTabPress, FastTabPressNavigationContext } from '../../src/ui/navigation/commitFastTabPress';

// Import fast-tab visual controller utilities that flip tab visibility immediately on finger down before React Navigation finishes.
import {
  // Registers a callback that updates a tab button's active/inactive visual state via native props.
  registerFastTabSidebarChromeApplier,

  // Global controller tracking which tab is visually shown and its revision counter.
  fastTabVisualController,

  // Schedules the real React Navigation route commit right after the visual screen switch paints.
  scheduleFastTabNavigation,

  // Immediately shows the target tab screen on the native layer and returns a revision number.
  showFastTabVisual,

  // Delay in milliseconds before committing the React Navigation route after a visual tab flip.
  TAB_BAR_NAVIGATION_SETTLE_DELAY_MS,

  // TypeScript union type of valid tab route names ('quotes' | 'chart' | 'trade' | 'history' | 'settings').
  type FastTabRouteName,
} from '../../src/ui/navigation/fastTabVisualController';

// Map each non-chart tab route name to its corresponding Ionicons outline icon name (Android default + iOS inactive state).
const icons = {
  // Double vertical arrows icon for the Quotes watchlist tab.
  quotes: 'swap-vertical-outline',

  // Upward trending arrow icon for the Trade positions/orders tab.
  trade: 'trending-up-outline',

  // Clock outline icon for the History closed-deals tab.
  history: 'time-outline',

  // Gear outline icon for the Settings tab.
  settings: 'settings-outline',
} as const;

// Native iPhone UITabBar filled active glyphs (used on iOS only; Android keeps outline icons unchanged).
const iosActiveIcons = {
  quotes: 'swap-vertical',
  trade: 'trending-up',
  history: 'time',
  settings: 'settings',
} as const;

// Map each tab route name to its translation key for localized display labels.
const tabLabelKeys: Record<FastTabRouteName, string> = {
  // Translation key for the Quotes tab label.
  quotes: 'Quotes',

  // Translation key for the Chart tab label.
  chart: 'Chart',

  // Translation key for the Trade tab label.
  trade: 'Trade',

  // Translation key for the History tab label.
  history: 'History',

  // Translation key for the Settings tab label.
  settings: 'Settings',
};

// Wait 500ms of idle time before prefetching public chart history for logged-out users at startup.
const PUBLIC_CHART_HISTORY_STARTUP_PREFETCH_DELAY_MS = 500;

// Maximum time (1500ms) the idle scheduler can wait before running the startup chart history prefetch.
const PUBLIC_CHART_HISTORY_STARTUP_PREFETCH_TIMEOUT_MS = 1500;

// Extract the event parameter type expected by React Navigation's `onPress` tab button callback.
type TabPressEvent = Parameters<NonNullable<BottomTabBarButtonProps['onPress']>>[0];

// Extract the event parameter type expected by React Navigation's `onPressIn` tab button callback.
type TabPressInEvent = Parameters<NonNullable<BottomTabBarButtonProps['onPressIn']>>[0];

// Alias React Native's raw touch event type for `onTouchStart`.
type TabTouchEvent = GestureResponderEvent;

// Define the props accepted by our custom `FastTabBarButton` component.
type FastTabBarButtonProps = BottomTabBarButtonProps & {
  // Unique React Navigation key identifying this specific route instance.
  routeKey: string;

  // Logical tab route name ('quotes', 'chart', 'trade', 'history', or 'settings').
  routeName: FastTabRouteName;

  // Localized text label to display on the tab button.
  label: string;

  // Color used for the icon and label when this tab is currently selected.
  activeColor: string;

  // Color used for the icon and label when this tab is not selected.
  inactiveColor: string;

  // Whether the icon and label should sit side-by-side (true in wide landscape) instead of stacked vertically.
  inlineLabels: boolean;

  // Hoisted window width and fontScale from ThemedTabsChrome so each tab button avoids its own useWindowDimensions listener.
  tabWindowWidth: number;
  tabFontScale: number;
};

// Define the props accepted by `FastTabVisualItem`, which renders the dual-layer active/inactive icon and label.
type FastTabVisualItemProps = {
  // Logical tab route name ('quotes', 'chart', 'trade', 'history', or 'settings').
  routeName: FastTabRouteName;

  // Localized text label for this tab.
  label: string;

  // Tint color when the tab is active.
  activeColor: string;

  // Tint color when the tab is inactive.
  inactiveColor: string;

  // True when rendering in wide landscape mode with icon and label on the same row.
  inlineLabels: boolean;

  // Whether React Navigation considers this tab selected on the current React render.
  initiallyActive: boolean;

  // Hoisted window dimensions from ThemedTabsChrome.
  tabWindowWidth: number;
  tabFontScale: number;
};

// Helper function that renders the appropriate vector icon for a given tab route, tint color, and iOS active state.
const renderPlatformTabIcon = (
  routeName: FastTabRouteName,
  color: string,
  activeOnIos = false,
) => {
  const isIos = Platform.OS === 'ios';
  if (routeName === 'chart') {
    // Use lightweight SVG candlestick icon (24pt Apple HIG size on iOS, 27px on Android) so live Store builds never stall loading MaterialIcons.ttf.
    return <CandlestickChartIcon size={isIos ? 24 : 27} color={color} />;
  }

  const iconName = isIos && activeOnIos
    ? (iosActiveIcons[routeName as keyof typeof iosActiveIcons] ?? 'ellipse')
    : (icons[routeName as keyof typeof icons] ?? 'ellipse-outline');

  return (
    <Ionicons
      name={iconName}
      size={isIos ? 23 : 25}
      color={color}
    />
  );
};

// Lazy-load the iOS-only Reanimated Liquid Glass tab layer switcher so Android
// Frame 0 never eagerly evaluates `react-native-reanimated` (`RTX5-MOBILE-3X` / `3W`).
type IosLiquidGlassFastTabLayersComponent =
  typeof import('../../src/ui/navigation/IosLiquidGlassFastTabLayers').IosLiquidGlassFastTabLayers;
let cachedIosLiquidGlassFastTabLayers: IosLiquidGlassFastTabLayersComponent | null = null;
function getIosLiquidGlassFastTabLayers(): IosLiquidGlassFastTabLayersComponent {
  if (!cachedIosLiquidGlassFastTabLayers) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedIosLiquidGlassFastTabLayers = (
      require('../../src/ui/navigation/IosLiquidGlassFastTabLayers') as typeof import('../../src/ui/navigation/IosLiquidGlassFastTabLayers')
    ).IosLiquidGlassFastTabLayers;
  }
  return cachedIosLiquidGlassFastTabLayers;
}

const FAST_TAB_LAYER_ACTIVE_STYLE = { opacity: 1 } as const;
const FAST_TAB_LAYER_INACTIVE_STYLE = { opacity: 0 } as const;

/**
 * Keeps each tab's icon and label inside the same native opacity layer.
 * A visual-route change can therefore never composite one as active without
 * the other, even when taps arrive faster than React Navigation can commit.
 */
const FastTabVisualItem = memo(function FastTabVisualItem({
  // Name of the tab route this visual item belongs to.
  routeName,

  // Translated label string for this tab.
  label,

  // Color used for the active layer.
  activeColor,

  // Color used for the inactive layer.
  inactiveColor,

  // Whether to lay out the icon and text horizontally (landscape) or vertically (portrait).
  inlineLabels,

  // Initial active state coming from React Navigation's `aria-selected` prop.
  initiallyActive,

  // Hoisted window width & font scale from ThemedTabsChrome.
  tabWindowWidth,
  tabFontScale,
}: FastTabVisualItemProps) {
  // When mounted inside the iOS Liquid Glass tab bar, drive active/inactive opacities natively
  // on the 120Hz UI thread via `highlightedIndexShared` instead of `setNativeProps` arrays.
  const iosSlotHighlight = useContext(IosLiquidGlassTabSlotHighlightContext);

  // Ref pointing to the native View holding the pre-rendered ACTIVE (highlighted) icon + label.
  const activeLayerRef = useRef<View>(null);

  // Ref pointing to the native View holding the pre-rendered INACTIVE (dimmed) icon + label.
  const inactiveLayerRef = useRef<View>(null);

  // Tracks whether this tab was most recently painted as active (true) or inactive (false) so we skip redundant native updates.
  const appliedActiveRef = useRef<boolean | null>(null);

  // Platform-aware icon renderer bound to this tab's active tint so iOS switches
  // cleanly between outline (inactive) and filled (active) glyphs while Android stays unchanged.
  const renderTabIcon = (name: FastTabRouteName, color: string) =>
    renderPlatformTabIcon(name, color, Platform.OS === 'ios' && color === activeColor);

  // Callback invoked by `fastTabVisualController` whenever the user taps any tab or the route changes.
  // When `IosLiquidGlassFastTabLayers` is mounted, `activeLayerRef` and `inactiveLayerRef` are null
  // so this remains a zero-cost no-op without referencing UI-thread Reanimated context.
  const applyVisualRoute = useCallback((visualRouteName: FastTabRouteName, force = false) => {
    // Check if the newly active visual route matches this button's route name.
    const active = visualRouteName === routeName;

    // A tab switch changes only the outgoing and incoming buttons. Avoid
    // sending native style updates to every unchanged icon/label pair.
    if (appliedActiveRef.current === active && !force) return;

    // Record the new active state so subsequent identical calls become no-ops.
    appliedActiveRef.current = active;

    // Instantly toggle opacity via flat plain style objects (avoiding nested
    // array writes to RN 0.88 Fabric `nativeProps_DEPRECATED` on Android).
    try {
      activeLayerRef.current?.setNativeProps({
        style: active ? FAST_TAB_LAYER_ACTIVE_STYLE : FAST_TAB_LAYER_INACTIVE_STYLE,
      });

      inactiveLayerRef.current?.setNativeProps({
        style: active ? FAST_TAB_LAYER_INACTIVE_STYLE : FAST_TAB_LAYER_ACTIVE_STYLE,
      });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes; React commit adopts state cleanly.
    }
  }, [routeName]);

  // Synchronously register this button's native opacity applier with the global fast-tab visual controller after layout.
  useLayoutEffect(() => {
    // These are the opacity values React just committed. Only restore native
    // selection if a newer optimistic tap differs from that real focus.
    appliedActiveRef.current = initiallyActive;

    // Register `applyVisualRoute` and return its cleanup function for unmount/re-registration.
    return registerFastTabSidebarChromeApplier(applyVisualRoute);
  }, [applyVisualRoute, initiallyActive]);

  // Helper that builds the inner icon + label JSX for either the active color or the inactive color.
  const renderPresentation = (color: string) => (
    <>
      {/* Fixed-size box that centers the tab icon. */}
      <View style={[styles.tabIconSlot, Platform.OS === 'ios' && styles.tabIconSlotIos]}>
        {renderTabIcon(routeName, color)}
      </View>

      {/* For the 'trade' tab, render the live floating P/L component; for all other tabs, render a normal Text label. */}
      {routeName === 'trade' ? (
        // MT5 parity: with open positions the label reads the live floating
        // P/L (green/red); the word "Trade" returns when the account is flat.
        <TradeTabFloatingPnl
          fallbackLabel={label}
          fallbackColor={color}
          hiddenLayer={
            Platform.OS === 'ios' &&
            !iosSlotHighlight &&
            (color === activeColor ? !initiallyActive : initiallyActive)
          }
          labelStyle={
            inlineLabels ? TAB_LABEL_STYLE_LANDSCAPE : TAB_LABEL_STYLE_PORTRAIT
          }
        />
      ) : (
        // Standard single-line text label for Quotes, Chart, History, and Settings.
        // Skip binary-search adjustsFontSizeToFit on normal-length tab labels across both iOS and Android.
        <Text
          maxFontSizeMultiplier={BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER}
          numberOfLines={1}
          adjustsFontSizeToFit={
            label.length > 9 ||
            tabFontScale > 1.15 ||
            tabWindowWidth < 360
          }
          minimumFontScale={0.72}
          style={[
            styles.tabLabel,
            inlineLabels && styles.tabLabelLandscape,
            { color },
            Platform.OS === 'ios' && styles.tabLabelIos,
          ]}
        >
          {label}
        </Text>
      )}
    </>
  );

  // Stack both the inactive layer and the active layer on top of each other inside one container.
  const IosGlassLayers = Platform.OS === 'ios' && iosSlotHighlight
    ? getIosLiquidGlassFastTabLayers()
    : null;
  const presentation = IosGlassLayers && iosSlotHighlight ? (
    <IosGlassLayers
      slotHighlight={iosSlotHighlight}
      inlineLabels={inlineLabels}
      inactiveContent={renderPresentation(inactiveColor)}
      activeContent={renderPresentation(activeColor)}
    />
  ) : (
    <View

      // Prevent React Native from flattening/removing this container view in the native view hierarchy.
      collapsable={false}

      // Let all touch events pass straight through to the parent PlatformPressable button.
      pointerEvents="none"
      style={styles.tabVisualItemRoot}
    >
      {/* Layer 1: Inactive (dimmed) icon and label, visible when `initiallyActive` is false. */}
      <View
        ref={inactiveLayerRef}
        collapsable={false}
        pointerEvents="none"
        style={[
          styles.tabVisualItemLayer,
          inlineLabels && styles.tabVisualItemLayerLandscape,
          { opacity: initiallyActive ? 0 : 1 },
        ]}
      >
        {renderPresentation(inactiveColor)}
      </View>

      {/* Layer 2: Active (highlighted) icon and label, visible when `initiallyActive` is true. */}
      <View
        ref={activeLayerRef}
        collapsable={false}
        pointerEvents="none"
        style={[
          styles.tabVisualItemLayer,
          inlineLabels && styles.tabVisualItemLayerLandscape,
          { opacity: initiallyActive ? 1 : 0 },
        ]}
      >
        {renderPresentation(activeColor)}
      </View>
    </View>
  );

  // If this is the Trade tab, wrap both layers in `TradeTabFloatingPnlProvider` so they share a single live P/L calculation.
  return routeName === 'trade'
    ? <TradeTabFloatingPnlProvider>{presentation}</TradeTabFloatingPnlProvider>
    : presentation;
});

/**
 * Handles a bottom-menu tap as soon as the finger goes down.
 * It shows the selected screen first, then updates the real navigation route.
 */
const FastTabBarButton = memo(function FastTabBarButton({
  // Name of the tab route ('quotes', 'chart', 'trade', 'history', 'settings').
  routeName,

  // Unique React Navigation route key for dispatching navigation actions.
  routeKey,

  // Localized label string for accessibility and visual display.
  label,

  // Active tint color for the selected tab state.
  activeColor,

  // Inactive tint color for the unselected tab state.
  inactiveColor,

  // Whether to use horizontal inline labels (wide landscape) or stacked vertical labels.
  inlineLabels,

  // Hoisted window width & font scale from ThemedTabsChrome.
  tabWindowWidth,
  tabFontScale,

  // Ignore React Navigation's default children because we render `FastTabVisualItem` instead.
  children: _children,

  // Standard `onPress` callback passed by React Navigation.
  onPress,

  // Standard `onPressIn` callback passed by React Navigation.
  onPressIn,

  // Standard `onPressOut` callback passed by React Navigation.
  onPressOut,

  // Remaining accessibility and layout props passed by React Navigation's BottomTabBar.
  ...props
}: FastTabBarButtonProps) {
  // Read the live tab navigation dispatcher from our custom context.
  const navigation = useContext(FastTabPressNavigationContext);

  // Keep a mutable ref to the latest navigation helper so delayed callbacks always read current state.
  const navigationRef = useRef(navigation);

  // Update the navigation ref on every render.
  navigationRef.current = navigation;

  // Create a per-button gesture gate that ensures one finger tap triggers tab activation only once.
  const pressGateRef = useRef(createBottomTabPressGate(interactionLifecycle.getEpoch));

  // Keep a mutable ref to the button's `disabled` prop for synchronous checks inside touch handlers.
  const disabledRef = useRef(props.disabled);

  // Sync the latest `disabled` flag on every render.
  disabledRef.current = props.disabled;

  // Store the latest `onPress`, `onPressIn`, and `onPressOut` callbacks in a ref so `runTabPress` stays referentially stable.
  const pressCallbacksRef = useRef({ onPress, onPressIn, onPressOut });

  // Update the callback ref on every render.
  pressCallbacksRef.current = { onPress, onPressIn, onPressOut };

  // Core function that executes the instant two-step tab switch when a button is pressed.
  const runTabPress = useCallback((event: TabPressEvent) => {
    // Ignore touches if the button is disabled or the app is not actively in the foreground.
    if (disabledRef.current || !interactionLifecycle.isForeground()) return;

    // Step 1: show the already-mounted screen immediately via native styles and get a revision token.
    const visualRevision = showFastTabVisual(routeName);

    // Close any open global ActionSheet right away when switching tabs.
    useUIState.getState().hideActionSheet();

    // Persist the synthetic touch event if needed so it remains valid inside the scheduled callback.
    (event as TabPressEvent & { persist?: () => void }).persist?.();

    // Define Step 2: commit the real route change to React Navigation after the visual frame has painted.
    const commitNavigation = () => {
      // A render between touch-down and this commit may change navigation
      // ownership. Read the latest callbacks and live focus at execution time.
      const callbacks = pressCallbacksRef.current;

      // Prefer committing through `commitFastTabPress` using live navigator state when available.
      if (navigationRef.current) {
        if (!commitFastTabPress(navigationRef.current, { name: routeName, key: routeKey }, visualRevision)) return;
      } else {
        // Fallback to React Navigation's default `onPress` handler if context is unavailable.
        callbacks.onPress?.(event);
      }

      // If the user switched to the Chart tab, schedule an idle prefetch of the selected symbol's candle history.
      if (routeName === 'chart') {
        // Route/focus adoption gets the next frame before optional cache or
        // network work. A superseding tap must not start hidden Chart work.
        scheduleIdleWork(() => {
          // Abort if the user tapped another tab in the meantime (revision changed).
          if (visualRevision !== null && fastTabVisualController.getSnapshot().revision !== visualRevision) return;

          // Read the currently selected chart symbol and timeframe from user preferences.
          const preferences = useUserPreferences.getState();

          // Trigger a background prefetch of the chart's historical candles.
          void prefetchChartSelectionHistory(
            preferences.chartSymbol,
            preferences.chartTimeframe,
          );
        }, { timeoutMs: 500 });
      }
    };

    // If Step 1 produced a visual revision, wait for the visual frame to settle before committing the React Navigation route; otherwise commit immediately.
    if (visualRevision !== null) {
      // A bottom-menu tap has no drawer animation to wait for.
      // Step 2: after that screen paints, make the real route match it.
      scheduleFastTabNavigation(visualRevision, commitNavigation, TAB_BAR_NAVIGATION_SETTLE_DELAY_MS);
    } else {
      commitNavigation();
    }
  }, [routeKey, routeName]);

  // Handler fired on the earliest raw touch-down event (`onTouchStart`).
  const handleTouchStart = useCallback((event: TabTouchEvent) => {
    // Reset the press gate at the start of a new finger gesture.
    pressGateRef.current.beginGesture();

    // Native tab-bar buttons cannot scroll. Reveal on the raw touch event,
    // before Pressability/responder negotiation or finger release.
    if (Platform.OS !== 'web' && pressCallbacksRef.current.onPress && pressGateRef.current.claimPressIn()) {
      runTabPress(event as TabPressEvent);
    }
  }, [runTabPress]);

  // Handler fired when React Native's Pressability responder recognizes `onPressIn`.
  const handlePressIn = useCallback((event: TabPressInEvent) => {
    // Forward the press-in event to any upstream listener provided by React Navigation.
    pressCallbacksRef.current.onPressIn?.(event);

    // Native responder grant can deliver press-in before touch-start. Let the
    // raw touch handler own activation so that order cannot dispatch twice.
    // Web clicks stay with PlatformPressable's link/modifier-key handling.
  }, []);

  // Handler fired on finger release (`onPress`) or keyboard/accessibility/web click.
  const handlePress: NonNullable<BottomTabBarButtonProps['onPress']> = useCallback((event) => {
    // Only run the tab press here if `handleTouchStart` did not already activate it during this gesture.
    if (pressGateRef.current.claimPress(event)) runTabPress(event);
  }, [runTabPress]);

  // Handler fired when the finger leaves the button (`onPressOut`).
  const handlePressOut: NonNullable<BottomTabBarButtonProps['onPressOut']> = useCallback((event) => {
    // Forward the press-out event to React Navigation's original callback if present.
    pressCallbacksRef.current.onPressOut?.(event);
  }, []);

  // Render the pressable tab button without Android ripple or opacity lag.
  return (
    <PlatformPressable
      {...props}

      // FIX: Remove the circular glass/ripple press effect when tapping across
      // the bottom menubar (Quotes, Chart, Trade, History, Settings).
      // React Navigation's BottomTabItem passes `android_ripple: { borderless: true }`
      // and PlatformPressable defaults `color` to `rgba(255, 255, 255, .32)`,
      // which creates a large frosted/sparkling circle over the tapped tab on Android.
      // Setting color/borderless/radius to undefined makes React Native's
      // `useAndroidRippleForView` return null so no native ripple is attached.
      android_ripple={{ color: undefined, borderless: undefined, radius: undefined }}
      pressColor="transparent"
      pressOpacity={1}
      hoverEffect={undefined}
      accessibilityLabel={label}
      onTouchStart={handleTouchStart}
      onPressIn={handlePressIn}
      onPress={handlePress}
      onPressOut={handlePressOut}
      unstable_pressDelay={0}
    >
      {/* Render the dual-layer active/inactive icon and label inside the button. */}
      <FastTabVisualItem
        routeName={routeName}
        label={label}
        activeColor={activeColor}
        inactiveColor={inactiveColor}
        inlineLabels={inlineLabels}
        initiallyActive={props['aria-selected'] === true}
        tabWindowWidth={tabWindowWidth}
        tabFontScale={tabFontScale}
      />
    </PlatformPressable>
  );
});

// Retained host component that renders the global or route-scoped bottom ActionSheet modal.
const GlobalActionSheetHost = memo(function GlobalActionSheetHost() {
  // Read the currently open global action sheet configuration (or null if closed).
  const actionSheet = useUIState((s) => s.actionSheet);

  // Read the numeric revision counter that increments every time an action sheet opens.
  const openRevision = useUIState((s) => s.actionSheetOpenRevision);

  // Read any preloaded global action sheet configuration kept warm in memory before opening.
  const preloadConfig = useUIState((s) => s.preloadedActionSheet);

  // Read the map of route-scoped action sheets (keyed by scope name).
  const scopedActionSheets = useUIState((s) => s.scopedActionSheets);

  // Read the map of preloaded route-scoped action sheets kept warm for instant opening.
  const preloadedScopedActionSheets = useUIState((s) => s.preloadedScopedActionSheets);

  // Read the currently active action sheet scope name (if a scoped sheet is active).
  const actionSheetScope = useUIState((s) => s.actionSheetScope);

  // Read the store action that closes the global action sheet.
  const hideActionSheet = useUIState((s) => s.hideActionSheet);

  // Read the store action that closes a specific scoped action sheet.
  const hideScopedActionSheet = useUIState((s) => s.hideScopedActionSheet);

  // Resolve the active scoped action sheet for the current scope, or null when no scope is set.
  const scopedActionSheet = actionSheetScope ? scopedActionSheets[actionSheetScope] : null;

  // Resolve the preloaded config for the current scope, or fall back to the first available preloaded scoped config.
  const scopedPreloadConfig = actionSheetScope
    ? preloadedScopedActionSheets[actionSheetScope]
    : Object.values(preloadedScopedActionSheets).find(Boolean) ?? null;

  // Pick whichever configuration should currently drive the ActionSheet UI (live global -> live scoped -> preloaded scoped -> preloaded global).
  const activeConfig = actionSheet || scopedActionSheet || scopedPreloadConfig || preloadConfig;

  // The modal is visible on screen if either a global or a scoped action sheet is actively open.
  const visible = actionSheet !== null || scopedActionSheet !== null;

  // Stable callback to dismiss whichever action sheet is currently open.
  const handleClose = useCallback(() => {
    // If a global action sheet is open, close it and stop.
    if (actionSheet !== null) {
      hideActionSheet();
      return;
    }

    // If a scoped action sheet is open, close that specific scope and stop.
    if (actionSheetScope) {
      hideScopedActionSheet(actionSheetScope);
      return;
    }

    // Fallback: ensure global action sheet state is cleared.
    hideActionSheet();
  }, [actionSheet, actionSheetScope, hideActionSheet, hideScopedActionSheet]);

  // Render the shared ActionSheet component with all options forwarded from `activeConfig`.
  return (
    <ActionSheet
      visible={visible}
      openRevision={openRevision}
      title={activeConfig?.title}
      titleAlign={activeConfig?.titleAlign}
      compactText={activeConfig?.compactText}
      presentation={activeConfig?.presentation}
      showActionIcons={activeConfig?.showActionIcons}
      deferOffscreenActions={activeConfig?.deferOffscreenActions}
      maximumVisibleActionRows={activeConfig?.maximumVisibleActionRows}
      actions={activeConfig?.actions ?? []}
      onClose={handleClose}
      searchable={activeConfig?.searchable}
      searchPlaceholder={activeConfig?.searchPlaceholder}
      detent={activeConfig?.detent}
      minimumTopInset={activeConfig?.minimumTopInset}
      instantOpen={activeConfig?.instantOpen}
      entryMotion={activeConfig?.entryMotion}
      mt5SlideMotionProfile={activeConfig?.mt5SlideMotionProfile}
      immediateHostHideOnClose={activeConfig?.immediateHostHideOnClose}
      visualKey={activeConfig?.visualKey}
      runActionAfterClose={activeConfig?.runActionAfterClose}
      androidKeyboardAvoidance={activeConfig?.androidKeyboardAvoidance}
      keepFullHeightOnKeyboard={activeConfig?.keepFullHeightOnKeyboard}
    />
  );
});

/**
 * Starts the logged-out Chart baseline from the lightweight tabs shell.
 *
 * Keeping this outside the retained Chart tree means its network dispatch is
 * not delayed by that screen's large initial render. It also survives Chart
 * surface lifecycle changes while Quotes remains visible. QueryClient owns
 * deduplication, so a very early Chart press safely joins this same request.
 */
const AnonymousChartHistoryStartupPrefetch = memo(function AnonymousChartHistoryStartupPrefetch() {
  // Subscribe to the startup work gate so we only prefetch once critical startup rendering is finished.
  const backgroundWorkAllowed = useSyncExternalStore(subscribeStartupBackgroundWork, isStartupBackgroundWorkAllowed, isStartupBackgroundWorkAllowed);

  // Check whether persisted user preferences have finished loading from storage.
  const hasHydrated = useUserPreferences((state) => state.hasHydrated);

  // Check whether the user is currently logged into a trading account.
  const isLoggedIn = useUserPreferences((state) => state.isLoggedIn);

  // Read the user's currently selected chart symbol (e.g., 'EURUSD').
  const chartSymbol = useUserPreferences((state) => state.chartSymbol);

  // Read the user's currently selected chart timeframe (e.g., 'M15', 'H1').
  const chartTimeframe = useUserPreferences((state) => state.chartTimeframe);

  // Remember which `SYMBOL:TIMEFRAME` pair was already prefetched so we do not dispatch duplicate requests.
  const dispatchedKeyRef = useRef('');

  // Run an effect to schedule the idle chart-history prefetch when conditions are met.
  useEffect(() => {
    // Wait until the startup gate allows background work.
    if (!backgroundWorkAllowed) return;

    // Normalize the symbol and timeframe to clean uppercase strings.
    const normalizedSymbol = chartSymbol.trim().toUpperCase();
    const normalizedTimeframe = chartTimeframe.trim().toUpperCase();

    // Skip this anonymous prefetch if the user is logged in, preferences haven't hydrated yet, or symbol/timeframe is blank.
    if (isLoggedIn || !hasHydrated || !normalizedSymbol || !normalizedTimeframe) {
      return undefined;
    }

    // Build a unique key combining the normalized symbol and timeframe.
    const prefetchKey = `${normalizedSymbol}:${normalizedTimeframe}`;

    // If we already dispatched a prefetch for this exact symbol + timeframe, do nothing.
    if (dispatchedKeyRef.current === prefetchKey) {
      return undefined;
    }

    // Schedule the network prefetch during idle CPU time (returning the cleanup function if dependencies change early).
    return scheduleIdleWork(
      () => {
        // Mark the key only when work really starts. If an intervening state
        // change cancels the idle callback, the next effect can reschedule it.
        dispatchedKeyRef.current = prefetchKey;

        // Prefetch historical candle bars for the selected symbol and timeframe into React Query cache.
        void prefetchChartSelectionHistory(normalizedSymbol, normalizedTimeframe).then((count) => {
          if (count > 0) {
            notifyChartSurfacePrefetchReady(normalizedSymbol, normalizedTimeframe);
          }
        });
      },
      {
        // Wait 500ms before starting idle work so initial UI interactions stay completely smooth.
        delayMs: PUBLIC_CHART_HISTORY_STARTUP_PREFETCH_DELAY_MS,

        // Ensure the callback runs within 1500ms even if the main thread stays busy.
        timeoutMs: PUBLIC_CHART_HISTORY_STARTUP_PREFETCH_TIMEOUT_MS,
      },
    );
  }, [backgroundWorkAllowed, chartSymbol, chartTimeframe, hasHydrated, isLoggedIn]);

  // This is a headless controller component, so it renders no UI.
  return null;
});

/**
 * Warms the Chart JS/HTML module, offscreen Chart tab scene, hidden Chart WebView
 * surface, and active authenticated broker chart history from the lightweight tabs
 * shell after Quotes finishes its initial paint.
 *
 * Staggers work across isolated foreground idle slices on confirmed high-RAM devices
 * (> 4.25 GiB, both Android and iOS) so the VERY FIRST switch from Quotes, Trade,
 * History, or Settings to Chart reveals a warm, pre-painted chart on Frame 0 instead
 * of blocking the tap frame with module evaluation + Chromium/WKWebView boot.
 * Low-RAM (<= 4.25 GiB) and memory-conserving devices stay strictly on-demand.
 */
const ChartStartupModuleAndHistoryWarmup = memo(function ChartStartupModuleAndHistoryWarmup() {
  const backgroundWorkAllowed = useSyncExternalStore(
    subscribeStartupBackgroundWork,
    isStartupBackgroundWorkAllowed,
    isStartupBackgroundWorkAllowed,
  );
  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const highRamConfirmed = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    hasConfirmedHighRamDevice,
    hasConfirmedHighRamDevice,
  );
  const isAppForeground = useAppForeground();
  const hasHydrated = useUserPreferences((state) => state.hasHydrated);
  const isLoggedIn = useUserPreferences((state) => state.isLoggedIn);
  const chartSymbol = useUserPreferences((state) => state.chartSymbol);
  const chartTimeframe = useUserPreferences((state) => state.chartTimeframe);
  const activeSessionNamespace = useSyncExternalStore(
    subscribeActiveBrokerSession,
    () => captureActiveBrokerSession()?.session.cacheNamespace ?? '',
    () => captureActiveBrokerSession()?.session.cacheNamespace ?? '',
  );
  const warmedModuleRef = useRef(false);
  const warmedTabRef = useRef(false);
  const warmedSurfaceRef = useRef(false);
  const dispatchedAuthPrefetchKeyRef = useRef('');

  useEffect(() => {
    if (!backgroundWorkAllowed || !hasHydrated || !isAppForeground) {
      return undefined;
    }

    const normalizedSymbol = chartSymbol.trim().toUpperCase();
    const normalizedTimeframe = chartTimeframe.trim().toUpperCase();
    const allowHighRamWarm =
      !conserveMemory &&
      highRamConfirmed &&
      !shouldConserveDeviceMemory() &&
      hasConfirmedHighRamDevice();
    const needsModuleWarm = allowHighRamWarm && !warmedModuleRef.current;
    const needsTabWarm = allowHighRamWarm && !warmedTabRef.current;
    const needsSurfaceWarm = allowHighRamWarm && !warmedSurfaceRef.current;
    const authPrefetchKey =
      isLoggedIn && activeSessionNamespace && normalizedSymbol && normalizedTimeframe
        ? `${activeSessionNamespace}:${normalizedSymbol}:${normalizedTimeframe}`
        : '';
    const needsAuthHistoryWarm =
      authPrefetchKey.length > 0 && dispatchedAuthPrefetchKeyRef.current !== authPrefetchKey;

    if (!needsModuleWarm && !needsTabWarm && !needsSurfaceWarm && !needsAuthHistoryWarm) {
      return undefined;
    }

    // Slice 1 (300ms): Prefetch real backend candle history for the active chart context
    // and notify any mounted hidden Chart surface as soon as candles land in RAM.
    const cancelHistoryWarm = needsAuthHistoryWarm
      ? scheduleIdleWork(
          () => {
            if (authPrefetchKey && dispatchedAuthPrefetchKeyRef.current !== authPrefetchKey) {
              dispatchedAuthPrefetchKeyRef.current = authPrefetchKey;
              void prefetchChartSelectionHistory(normalizedSymbol, normalizedTimeframe).then((count) => {
                if (count > 0) {
                  notifyChartSurfacePrefetchReady(normalizedSymbol, normalizedTimeframe);
                }
              });
            }
          },
          {
            delayMs: 300,
            timeoutMs: 1100,
          },
        )
      : undefined;

    // Slice 2 (900ms, high-RAM foreground only): Evaluate ChartScreen.native &
    // pre-build the WebView HTML bundle off the user's tap frame on both Android and iOS.
    const cancelModuleWarm = needsModuleWarm
      ? scheduleIdleWork(
          () => {
            if (
              !warmedModuleRef.current &&
              AppState.currentState === 'active' &&
              !shouldConserveDeviceMemory() &&
              hasConfirmedHighRamDevice()
            ) {
              warmedModuleRef.current = true;
              preloadChartScreenModule();
            }
          },
          {
            delayMs: 900,
            timeoutMs: 2000,
          },
        )
      : undefined;

    // Slice 3 (1350ms, high-RAM foreground only): Mount the hidden Chart tab layer
    // offscreen (`FastTabNavigator` on Android, `LazyTabGate` on iOS) without
    // starting heavy focus-gated subscriptions, so the Chart SceneLayer exists
    // and is Fabric-committed before the first Chart tab tap.
    const cancelTabWarm = needsTabWarm
      ? scheduleIdleWork(
          () => {
            if (
              !warmedTabRef.current &&
              AppState.currentState === 'active' &&
              !shouldConserveDeviceMemory() &&
              hasConfirmedHighRamDevice()
            ) {
              warmedTabRef.current = true;
              preloadFastTabRoute('chart');
            }
          },
          {
            delayMs: 1350,
            timeoutMs: 2600,
          },
        )
      : undefined;

    // Slice 4 (1800ms, high-RAM foreground only): Boot the hidden Chart WebView
    // surface in its own isolated idle slice after ChartScreenInner has settled,
    // without clobbering any active Quotes ActionSheet symbol preview target.
    const cancelSurfaceWarm = needsSurfaceWarm
      ? scheduleIdleWork(
          () => {
            if (
              !warmedSurfaceRef.current &&
              AppState.currentState === 'active' &&
              !shouldConserveDeviceMemory() &&
              hasConfirmedHighRamDevice()
            ) {
              warmedSurfaceRef.current = true;
              if (!getChartSurfacePrewarmRequest()?.symbol) {
                requestChartSurfacePrewarm();
              }
            }
          },
          {
            delayMs: 1800,
            timeoutMs: 3200,
          },
        )
      : undefined;

    return () => {
      cancelHistoryWarm?.();
      cancelModuleWarm?.();
      cancelTabWarm?.();
      cancelSurfaceWarm?.();
    };
  }, [
    activeSessionNamespace,
    backgroundWorkAllowed,
    chartSymbol,
    chartTimeframe,
    conserveMemory,
    hasHydrated,
    highRamConfirmed,
    isAppForeground,
    isLoggedIn,
  ]);

  return null;
});

// Helper wrapper component that gives the left Sidebar Drawer direct access to the bottom-tab `navigation` object.
function SidebarTabNavigationRegistrar({
  // Child elements (the tab screens and bottom tab bar) rendered inside the navigator layout.
  children,

  // React Navigation helper object for the bottom-tabs navigator.
  navigation,
}: {
  children: React.ReactNode;
  navigation: NavigationHelpers<ParamListBase>;
}) {
  // Track routes already preloaded (or focused) in this session so preload dispatches at most once per tab.
  const preloadedRoutesRef = useRef(new Set<string>());

  // Register a handler so tapping a main tab in the Sidebar Drawer navigates to `path.slice(1)` (e.g., '/quotes' -> 'quotes').
  useEffect(() => registerSidebarTabNavigationHandler((path: SidebarMountedTabPath) => {
    const routeName = path.slice(1);
    preloadedRoutesRef.current.add(routeName);
    navigation.navigate(path.slice(1));
  }), [navigation]);

  // Allow the open Sidebar Drawer on Android to pre-mount lazy primary tabs (such as Trade) offscreen
  // after its open animation finishes so the first sidebar tap reveals cached pixels on Frame 0.
  useEffect(() => registerSidebarTabPreloadHandler((path: SidebarMountedTabPath) => {
    const routeName = path.slice(1);
    if (preloadedRoutesRef.current.has(routeName)) {
      return;
    }

    const currentState = navigation.getState?.() as
      | {
          index?: number;
          routes?: Array<{ key: string; name: string }>;
          preloadedRouteKeys?: string[];
        }
      | undefined;
    const targetRoute = currentState?.routes?.find((route) => route.name === routeName);
    if (!targetRoute) {
      return;
    }

    preloadedRoutesRef.current.add(routeName);
    const alreadyFocused =
      typeof currentState?.index === 'number' &&
      currentState.routes?.[currentState.index]?.key === targetRoute.key;
    const alreadyPreloaded = Boolean(currentState?.preloadedRouteKeys?.includes(targetRoute.key));
    if (alreadyFocused || alreadyPreloaded) {
      return;
    }

    preloadFastTabRoute(routeName);
    navigation.dispatch(CommonActions.preload(routeName));
  }), [navigation]);

  // Render the navigator's children unchanged.
  return <>{children}</>;
}

// Thin wrapper: derive the tab-bar inputs from the path here so the memoized
// navigator below does not reconcile on every route change. Pushing a sidebar
// detail over an already-active detail keeps both props stable, so the whole
// Tabs subtree (5 mounted screens) skips reconciliation on those navigations.
/**
 * Main navigator configuring the bottom tab/menu bar. Handles routing between primary sections (Quotes, Chart, Trade, History, Settings).
 */
export default function TabsLayout() {
  // Read the current URL pathname from Expo Router (e.g., `/quotes`, `/chart`, `/trade`).
  const pathname = usePathname();

  // Store the previous pathname in a ref so we can detect when the route actually changes.
  const previousPathRef = useRef(pathname);

  // Check whether the user is currently on the Chart tab (`/chart`).
  const isChartTab = pathname === '/chart' || pathname.startsWith('/chart');

  // Whenever `pathname` changes, automatically clean up any retained overlays or action sheets from the previous screen.
  useEffect(() => {
    // Only run cleanup when the current pathname differs from the previous pathname.
    if (previousPathRef.current !== pathname) {
      // Read the current state of the retained sidebar destination host.
      const hostedDestination = sidebarDestinationController.getSnapshot();

      // Check if we are in the middle of restoring the retained Accounts screen when backing out of the Broker flow.
      const isRestoringAccountsFromBrokerFlow =
        hostedDestination.activeDestination === 'accounts'
        && hostedDestination.source === 'route-sync';

      // A hosted sidebar page may push a normal stack route (for example,
      // About -> Privacy Policy). Reveal that real route as soon as its path
      // changes instead of leaving the independent fast host over it.
      // Broker-flow Back is the inverse handoff: it deliberately restores the
      // retained Accounts screen before the native route pops. The tabs tree
      // can be frozen while root-stack routes are above it, so its remembered
      // previous pathname is not reliable proof of that handoff. The explicit
      // route-sync ownership is the stable signal.
      if (!isRestoringAccountsFromBrokerFlow) {
        hideSidebarDestination();
      }

      // Chart Preferences is a retained overlay (no route push). Clear it when
      // the user leaves the chart tab / navigates elsewhere so it never sticks.
      hideChartConfigDestination();
      hideChartSettingsHost();

      // The symbol picker is also retained outside ChartScreen; close its host
      // on navigation so hidden native pixels cannot reappear on another tab.
      hideChartSymbolPickerSheet();

      // Close any retained About sub-screen (Privacy Policy, Contact, Account Deletion).
      hideAboutDetailDestination();

      // Close the retained History date-range filter overlay if open.
      hideHistoryFilterHost();

      // Close the retained Trade position action overlay (Close / Modify Position) if open.
      hideTradePositionActionHost();

      // Close Quotes retained overlays (floating symbol sheet + add-symbol modal host) on navigation
      // so neither can linger invisibly over another tab on iOS.
      hideQuotesSymbolActionSheet();
      hideQuotesAddSymbolHost();

      // Read a synchronous snapshot of the global UI state to check if any ActionSheet is open.
      const uiState = useUIState.getState();

      // Check whether a route-scoped ActionSheet is currently visible.
      const visibleScopedActionSheet = uiState.actionSheetScope
        ? uiState.scopedActionSheets[uiState.actionSheetScope] !== null
        : false;

      // If either a global or scoped ActionSheet is open during route change, dismiss it.
      if (uiState.actionSheet !== null || visibleScopedActionSheet) {
        useUIState.getState().hideActionSheet();
      }
    }

    // Update `previousPathRef` to the new pathname for the next comparison.
    previousPathRef.current = pathname;
  }, [pathname]);

  // Render the memoized inner layout, passing only the boolean `isChartTab` so non-chart navigations don't re-render the tree.
  return (
    <TabsLayoutInner isChartTab={isChartTab} />
  );
}

/**
 * Theme-dependent tab chrome only. Kept outside the retained tab screens and
 * launch hosts so a theme tap does not re-render Quotes/Chart/Trade trees.
 */
const ThemedTabsChrome = memo(function ThemedTabsChrome({
  // True when the active tab is `/chart`.
  isChartTab,
}: {
  isChartTab: boolean;
}) {
  // Read whether the Chart screen is currently in fullscreen mode (which hides the bottom tab bar).
  const isChartFullscreen = useUIState((s) => s.isChartFullscreen);

  // Read whether Bar Replay mode is open on the Chart tab (hides the bottom tab bar until replay exits).
  const isChartBarReplayActive = useUIState((s) => s.isChartBarReplayActive);

  // Read whether a search bar is currently active (which also hides the bottom tab bar).
  const isSearchActive = useUIState((s) => s.isSearchActive);

  // Read whether an inline numeric/text input inside the Chart is active.
  const isChartInlineInputActive = useUIState((s) => s.isChartInlineInputActive);

  // Read how many pixels the Chart tab bar should lift upward when an inline keyboard is open.
  const chartTabBarKeyboardLift = useUIState((s) => s.chartTabBarKeyboardLift);

  // Subscribe to the Trade position action host state so we can conceal the tab bar while closing/modifying a trade.
  const tradePositionActionSnapshot = useSyncExternalStore(
    tradePositionActionHostController.subscribe,
    tradePositionActionHostController.getSnapshot,
    tradePositionActionHostController.getSnapshot,
  );

  // Read the current theme mode ('dark' or 'light').
  const themeMode = useThemeMode();

  // Boolean shorthand for dark mode.
  const isDark = themeMode === 'dark';

  // Select the light (`GLight`) or dark (`GDark`) theme token palette.
  const T = themeMode === 'light' ? GLight : GDark;

  // Get the translation function `t` for localizing tab labels.
  const { t } = useTranslation();

  // Read device safe-area insets (notch, status bar, home indicator, landscape side insets).
  const insets = useSafeAreaInsets();

  // Read current window width, height, and accessibility font scale.
  const { width, height, fontScale } = useWindowDimensions();

  // Memoized layout wrapper callback that registers the Sidebar Drawer tab navigation bridge.
  const renderTabsLayout = useCallback(({
    children,
    navigation,
  }: {
    children: React.ReactNode;
    navigation: NavigationHelpers<ParamListBase>;
  }) => (
    <SidebarTabNavigationRegistrar navigation={navigation}>
      {children}
    </SidebarTabNavigationRegistrar>
  ), []);

  // Determine whether the device is currently held in landscape orientation.
  const isLandscape = width > height;

  // Hide the bottom tab bar completely when Chart is fullscreen, Bar Replay is active, Chart inline input is focused, or search is active.
  const shouldHideMenu =
    (isChartFullscreen && isChartTab) ||
    (isChartBarReplayActive && isChartTab) ||
    (isChartTab && isChartInlineInputActive) ||
    isSearchActive;

  // Subscribe only to the boolean visibility of the Chart SL/TP & Pending Order portal so
  // iOS can cleanly conceal the floating Liquid Glass menubar while the sheet is open without
  // re-rendering tab chrome on live quote ticks. Android stays 100% unchanged.
  const isChartTradeSheetVisible = useIsChartTradeSheetPortalVisible();

  // Temporarily slide/hide the tab bar when the Trade Position Action overlay is visible
  // (or on iOS when the Chart SL/TP & Pending Order sheet is presented).
  const shouldConcealMenuForTradeAction =
    tradePositionActionSnapshot.visible ||
    (Platform.OS === 'ios' && isChartTradeSheetVisible);

  // Lift the bottom tab bar above the keyboard on the Chart tab when `chartTabBarKeyboardLift` is positive.
  const shouldLiftChartTabBar =
    isChartTab &&
    !shouldHideMenu &&
    chartTabBarKeyboardLift > 0;

  // Compute responsive bottom tab-bar height, vertical paddings, and whether labels fit inline beside icons.
  const tabBarLayout = resolveBottomTabBarLayout({
    availableWidth: Math.max(0, width - insets.left - insets.right),
    safeAreaBottom: insets.bottom,
    isLandscape,
    viewportHeight: height,
    fontScale,
    platform: Platform.OS,
  });

  // Extract the computed total height of the bottom tab bar.
  const tabBarHeight = tabBarLayout.height;

  // Extract top padding, bottom padding, and inline-label mode from the layout result.
  const { paddingTop, paddingBottom, useInlineLabels } = tabBarLayout;

  // Institutional dark canvas (#121212) / crisp white light surface (#FFFFFF) matching Quotes, Trade, History, Settings, and Chart.
  const tabBarBackgroundColor = isDark ? T.bg : '#FFFFFF';

  // Memoize the base style object for the bottom tab bar container.
  const tabBarStyle = useMemo(
    () => ({
      // Institutional #121212 canvas in dark mode, pure white (#FFFFFF) in light mode.
      backgroundColor: tabBarBackgroundColor,

      // Subtle 1px top border separating the tab bar from screen content.
      borderTopColor: isDark ? T.borderSubtle : 'rgba(0,0,0,0.05)',
      borderTopWidth: 1,

      // Apply the calculated height and vertical/horizontal safe-area paddings.
      height: tabBarHeight,
      paddingTop,
      paddingBottom,
      paddingLeft: Math.max(insets.left, 0),
      paddingRight: Math.max(insets.right, 0),
    }),
    [T.borderSubtle, insets.left, insets.right, isDark, paddingBottom, paddingTop, tabBarBackgroundColor, tabBarHeight],
  );

  // Choose the muted color for unselected tab icons and labels.
  const inactiveTabColor = isDark ? T.textMuted : T.textDimmed;

  // Use the primary trading blue color (`T.trading.buy.primary`) for the active tab icon and label.
  const bottomTabActiveColor = T.trading.buy.primary;

  // On iOS, the floating Liquid Glass tab bar overlays scrollable list tabs edge-to-edge so
  // rows blur organically behind the glass; only the Chart tab reserves `tabBarHeight` beneath
  // its bottom Sell/Lot/Buy dock (cleared to 0 in fullscreen) so buttons never overlap the pill.
  const chartSceneStyle = useMemo(
    () =>
      Platform.OS === 'ios' && !shouldHideMenu
        ? {
            paddingBottom: tabBarHeight,
            backgroundColor: tabBarBackgroundColor,
          }
        : undefined,
    [shouldHideMenu, tabBarBackgroundColor, tabBarHeight],
  );

  // Pre-warm action routes once in the background after the tab navigator mounts
  // (skipped on Android so unvisited route bundles are not eagerly allocated in Hermes RAM).
  useEffect(() => (Platform.OS === 'android' ? undefined : warmActionRoutes()), []);

  // On ALL iOS 16.4–26+ devices whose installed binary includes Apple's native UITabBarController
  // Fabric views (`RNSTabsHostIOS` / `RNSTabsScreenIOS`), render Apple's real built-in `NativeTabs`
  // bar directly (native Liquid Glass on iOS 26+, crisp native UIKit UITabBar on iOS 16.4–18).
  // Android, Web, and older App Store iOS binaries continue using `FastTabs` untouched.
  const iosNativeTabsRuntime = useMemo(
    () => loadIosNativeLiquidGlassTabsRuntime(Platform.OS),
    [],
  );

  const nativeTabLabels = useMemo(
    () => ({
      quotes: t('Quotes'),
      chart: t('Chart'),
      trade: t('Trade'),
      history: t('History'),
      settings: t('Settings'),
    }),
    [t],
  );

  // Give Chart's Sell/Lot/Buy dock a clean 4pt hairline clearance above Apple's floating iOS 26
  // Liquid Glass pill (or exact `tabBarHeight` above the docked iOS 16–18 native UITabBar).
  const nativeChartSceneStyle = useMemo(
    () =>
      Platform.OS === 'ios' && !shouldHideMenu
        ? {
            paddingBottom: tabBarHeight + (iosNativeTabsRuntime?.isLiquidGlass ? 4 : 0),
            backgroundColor: tabBarBackgroundColor,
          }
        : undefined,
    [iosNativeTabsRuntime?.isLiquidGlass, shouldHideMenu, tabBarBackgroundColor, tabBarHeight],
  );

  if (Platform.OS === 'ios' && iosNativeTabsRuntime) {
    return (
      <IosNativeLiquidGlassTabs
        NativeTabs={iosNativeTabsRuntime.NativeTabs}
        isLiquidGlass={iosNativeTabsRuntime.isLiquidGlass}
        isDark={isDark}
        containerBg={tabBarBackgroundColor}
        activeColor={bottomTabActiveColor}
        profitColor={T.trading.profit}
        hidden={shouldHideMenu || shouldConcealMenuForTradeAction}
        disableHiddenAnimation={shouldConcealMenuForTradeAction}
        tabBarHeight={tabBarHeight}
        chartContentStyle={nativeChartSceneStyle}
        labels={nativeTabLabels}
      />
    );
  }

  // Mount non-initial tabs lazily on Android and whenever memory conservation is active
  // to cut cold-start Hermes & native view RAM; keep high-RAM iOS FastTabs eager.
  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const shouldLazyMountTab = Platform.OS === 'android';

  const navigatorSafeAreaInsets = useMemo(
    () => ({ left: insets.left, right: insets.right, top: insets.top, bottom: insets.bottom }),
    [insets.bottom, insets.left, insets.right, insets.top],
  );

  const resolvedTabBarStyle = useMemo(
    () =>
      shouldHideMenu
        ? ({ display: 'none' } as const)
        : [
          tabBarStyle,
          shouldConcealMenuForTradeAction && {
            opacity: 0,
            transform: [{ translateY: tabBarHeight }],
          },
          shouldLiftChartTabBar && {
            position: 'absolute' as const,
            left: 0,
            right: 0,
            bottom: chartTabBarKeyboardLift + Math.max(insets.bottom, 0),
          },
        ],
    [
      chartTabBarKeyboardLift,
      insets.bottom,
      shouldConcealMenuForTradeAction,
      shouldHideMenu,
      shouldLiftChartTabBar,
      tabBarHeight,
      tabBarStyle,
    ],
  );

  // Keep latest chrome display values in a ref so each route's `tabBarButton` callback stays stable across chrome updates.
  const tabBarButtonChromeRef = useRef({
    tabWindowWidth: width,
    tabFontScale: fontScale,
    t,
  });
  tabBarButtonChromeRef.current = {
    tabWindowWidth: width,
    tabFontScale: fontScale,
    t,
  };

  const screenOptions = useCallback(({ route }: { route: { key: string; name: string } }) => ({
    // Each tab screen renders its own custom top header, so hide React Navigation's default header.
    headerShown: false,

    // Compute the dynamic style array for the bottom tab bar based on fullscreen, trade action, and keyboard lift states.
    tabBarStyle: resolvedTabBarStyle,

    // Pass active and inactive tint colors.
    tabBarActiveTintColor: bottomTabActiveColor,
    tabBarInactiveTintColor: inactiveTabColor,

    // Disable React Navigation's built-in icon and label rendering because `FastTabBarButton` renders `FastTabVisualItem` directly.
    tabBarIcon: () => null,
    tabBarLabel: () => null,

    // Keep tab item backgrounds transparent.
    tabBarActiveBackgroundColor: 'transparent',
    tabBarItemStyle: TAB_BAR_ITEM_TRANSPARENT_STYLE,

    // Automatically hide the tab bar when the keyboard opens on non-Chart tabs (Chart manages its own keyboard lift).
    // Derive from `route.name` instead of `isChartTab` so entering/leaving Chart never rebuilds `screenOptions` or all 5 tab buttons.
    tabBarHideOnKeyboard: route.name !== 'chart',

    // Render our custom zero-latency `FastTabBarButton` for every tab item.
    tabBarButton: (props: BottomTabBarButtonProps) => {
      const chrome = tabBarButtonChromeRef.current;
      return (
        <FastTabBarButton
          {...props}
          routeName={route.name as FastTabRouteName}
          routeKey={route.key}
          label={chrome.t(tabLabelKeys[route.name as FastTabRouteName])}
          activeColor={bottomTabActiveColor}
          inactiveColor={inactiveTabColor}
          inlineLabels={useInlineLabels}
          tabWindowWidth={chrome.tabWindowWidth}
          tabFontScale={chrome.tabFontScale}
        />
      );
    },

    // Mount tabs lazily on Android or memory-conserving devices (loaded on first visit).
    lazy: shouldLazyMountTab || conserveMemory,
  }), [
    bottomTabActiveColor,
    conserveMemory,
    inactiveTabColor,
    resolvedTabBarStyle,
    shouldLazyMountTab,
    useInlineLabels,
  ]);

  const chartScreenOptions = useMemo(
    () => ({
      title: t('Chart'),
      lazy: shouldLazyMountTab || conserveMemory,
      sceneStyle: chartSceneStyle,
    }),
    [chartSceneStyle, conserveMemory, shouldLazyMountTab, t],
  );
  const tradeScreenOptions = useMemo(() => ({ title: t('Trade') }), [t]);
  const historyScreenOptions = useMemo(() => ({ title: t('History') }), [t]);
  const settingsScreenOptions = useMemo(() => ({ title: t('Settings') }), [t]);

  // Render the custom `FastTabs` (`Tabs`) navigator and its 5 tab screens.
  return (
    <Tabs

      // Wrap the navigator body in `SidebarTabNavigationRegistrar` so the left drawer can switch tabs.
      layout={renderTabsLayout}

      // Pressing hardware Back on a non-initial tab returns to the first route (`quotes`).
      backBehavior='firstRoute'

      // Keep all 5 tab screens attached in memory so switching between them is instant.
      detachInactiveScreens={false}

      // Pass explicit safe-area insets down to the navigator.
      safeAreaInsets={navigatorSafeAreaInsets}

      // Configure per-screen options for the bottom tab bar.
      screenOptions={screenOptions}
    >
      {/* Tab 1: Quotes watchlist screen (`/quotes`), initial tab mounted immediately. */}
      <Tabs.Screen name='quotes' options={{ title: t('Quotes'), lazy: false }} />

      {/* Tab 2: Interactive Candlestick Chart screen (`/chart`). */}
      <Tabs.Screen name='chart' options={chartScreenOptions} />

      {/* Tab 3: Live Trade positions and orders screen (`/trade`). */}
      <Tabs.Screen name='trade' options={tradeScreenOptions} />

      {/* Tab 4: Closed deals and orders History screen (`/history`). */}
      <Tabs.Screen name='history' options={historyScreenOptions} />

      {/* Tab 5: Account management and app Settings screen (`/settings`). */}
      <Tabs.Screen name='settings' options={settingsScreenOptions} />
    </Tabs>
  );
});

// Memoized inner shell that combines the tab navigator with retained overlay/portal hosts.
const TabsLayoutInner = memo(function TabsLayoutInner({
  // Boolean indicating whether `/chart` is the currently active route.
  isChartTab,
}: {
  isChartTab: boolean;
}) {
  // Theme is confined to ThemedTabsChrome so launch hosts and tab bodies are
  // not reconciled on every light/dark press.
  return (
    // Root full-screen flex container for the tabs layout and its portal hosts.
    <View style={styles.root}>
      {/* Provide portal context so ChartScreen can render its trade sheet and feedback dialogs at the root level. */}
      <ChartTradeSheetPortalProvider>
        {/* Headless helper that prefetches initial chart candles for logged-out users during idle time. */}
        <AnonymousChartHistoryStartupPrefetch />

        {/* Headless helper that warms the Chart bundle and authenticated chart history right after Quotes paints. */}
        <ChartStartupModuleAndHistoryWarmup />

        {/* Give `ThemedTabsChrome` immediate theme render priority so the visible tab bar updates right away on theme toggle. */}
        <ThemeModeRenderPriorityContext.Provider value="immediate">
          <ThemedTabsChrome isChartTab={isChartTab} />
        </ThemeModeRenderPriorityContext.Provider>

        {/* Defer mounting background retained overlay hosts until right after Frame 0 paints so initial Quotes launch stays instantaneous. */}
        <DeferredTabRetainedHosts />
      </ChartTradeSheetPortalProvider>
    </View>
  );
});

/**
 * Mounts the shared retained tab overlay/portal hosts immediately after the
 * first visual frame paints. This removes 6 heavy modal/sheet subtrees from
 * cold-start Frame 0 while keeping every sheet pre-mounted before the user's
 * first tap.
 */
const DeferredTabRetainedHosts = memo(function DeferredTabRetainedHosts() {
  const [mounted, setMounted] = useState(false);
  const [mountStage, setMountStage] = useState(1);

  // Until physical RAM is confirmed high, treat this device like a low-RAM
  // phone: only the global sheet host mounts in Stage 1 so low-tier devices
  // never commit several transformed sheet hosts in one Fabric batch.
  const hasConfirmedHighRam = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    hasConfirmedHighRamDevice,
    hasConfirmedHighRamDevice,
  );

  useEffect(() => {
    return scheduleAfterVisualFrame(() => {
      setMounted(true);
    });
  }, []);

  useEffect(() => {
    if (!mounted || mountStage >= 2) {
      return undefined;
    }

    return scheduleIdleWork(
      () => {
        setMountStage(2);
      },
      { delayMs: hasConfirmedHighRam ? 80 : 280, timeoutMs: hasConfirmedHighRam ? 600 : 900 },
    );
  }, [hasConfirmedHighRam, mountStage, mounted]);

  if (!mounted) {
    return null;
  }

  return (
    // Give background retained overlay hosts deferred ('retained') theme priority so they don't block theme switches.
    <ThemeModeRenderPriorityContext.Provider value="retained">
      {/* Stage 2: Chart trade sheet & feedback portal (staggered one idle turn later, positioned below GlobalActionSheetHost in z-order). */}
      {mountStage >= 2 ? (
        <>
          {/* Portal host that renders the Chart quick-trade bottom sheet above the tab bar. */}
          <ChartTradeSheetPortalHost />

          {/* Trade receipts / result dialogs stack above the sheet entry. */}
          <ChartTradeFeedbackPortalHost />
        </>
      ) : null}

      {/* Stage 1: Global & Quotes action sheets needed immediately on the initial Quotes tab. */}
      {/* Pre-mounted host for global and scoped bottom ActionSheets. */}
      <GlobalActionSheetHost />

      {/* Pre-mounted host for the Quotes screen symbol action sheet (New Order, Chart, Properties, etc.).
          On low-RAM or unconfirmed-RAM devices it waits for Stage 2 so Stage 1 only commits the global host. */}
      {hasConfirmedHighRam || mountStage >= 2 ? <QuotesSymbolActionSheetHost /> : null}

      {/* Stage 2: Keep the chart picker pre-mounted beside global hosts. Its dedicated
          layer can reveal on the first native frame without competing with
          a shared ActionSheet already used by another destination. */}
      {mountStage >= 2 ? <ChartSymbolPickerSheetHost /> : null}
    </ThemeModeRenderPriorityContext.Provider>
  );
});

const TAB_BAR_ITEM_TRANSPARENT_STYLE = { backgroundColor: 'transparent' } as const;

// Stylesheet defining layout rules for the tabs root container and custom dual-layer tab buttons.
const styles = StyleSheet.create({
  // Full-screen flex container that allows children to shrink below their intrinsic minimum size if needed.
  root: { flex: 1, minHeight: 0, minWidth: 0 },

  // Outer wrapper for each tab button's visual content, ensuring at least a 44pt accessible touch target height.
  tabVisualItemRoot: {
    alignSelf: 'stretch',
    flex: 1,
    minHeight: 44,
    minWidth: 0,
  },

  // Absolute-fill layer used by both the active and inactive icon+label pairs in portrait mode (centered inside the iOS floating glass pill, top-aligned on Android).
  tabVisualItemLayer: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    flexDirection: 'column',
    justifyContent: Platform.OS === 'ios' ? 'center' : 'flex-start',
  },

  // Additional style applied in wide landscape mode to place the icon and label side-by-side horizontally.
  tabVisualItemLayerLandscape: {
    flexDirection: 'row',
    justifyContent: 'center',
    paddingHorizontal: 4,
    gap: 4,
  },

  // Fixed-size box that centers each tab's vector icon.
  tabIconSlot: {
    alignItems: 'center',
    height: 28,
    justifyContent: 'center',
    width: 31,
  },

  // Apple HIG compact iPhone UITabBar icon slot (25pt height).
  tabIconSlotIos: {
    height: 25,
    width: 28,
  },

  // Base typography and alignment for the tab label text in portrait mode.
  tabLabel: {
    alignSelf: 'stretch',
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    marginBottom: 4,
    minWidth: 0,
    paddingHorizontal: 2,
    fontWeight: FONT_WEIGHT.medium,
    textAlign: 'center',
    ...TEXT_METRICS,
  },

  // Native iPhone UITabBar 10pt label typography.
  tabLabelIos: {
    fontSize: FONT_SIZE.micro,
    lineHeight: LINE_HEIGHT.micro,
    marginTop: 1,
    marginBottom: 0,
    letterSpacing: LETTER_SPACING.subtle,
  },

  // Modifier style for the tab label text when rendered inline in wide landscape mode.
  tabLabelLandscape: {
    alignSelf: 'center',
    flex: 1,
    flexShrink: 1,
    marginBottom: 0,
  },
});

// Pre-allocated style array for `TradeTabFloatingPnl` in portrait orientation (avoids creating a new array on every render).
const TAB_LABEL_STYLE_PORTRAIT = Platform.OS === 'ios'
  ? [styles.tabLabel, styles.tabLabelIos]
  : [styles.tabLabel];

// Pre-allocated style array for `TradeTabFloatingPnl` in wide landscape orientation.
const TAB_LABEL_STYLE_LANDSCAPE = Platform.OS === 'ios'
  ? [styles.tabLabel, styles.tabLabelLandscape, styles.tabLabelIos]
  : [
    styles.tabLabel,
    styles.tabLabelLandscape,
  ];
