// ============================================================================
// FILE: src/ui/navigation/IosNativeLiquidGlassTabs.tsx
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Renders Apple's REAL built-in `UITabBarController` via
//   `expo-router/native-tabs` (`react-native-screens` `RNSTabsHostIOS`) across
//   ALL iOS 16.4–26+ devices whose binary links native Fabric tabs.
//
//   - On iOS 26+ (`isLiquidGlass === true`): authentic system-built-in Liquid
//     Glass `UITabBarController` (WindowServer optical refraction, live drag
//     highlight, adaptive luminance vibrancy, and Apple Taptic Engine haptics).
//   - On iOS 16.4–18 (`isLiquidGlass === false`): crisp native UIKit `UITabBar`
//     with system chrome material blur, solid theme-matched tint/background,
//     subtle hairline shadow, and zero scroll-edge transparency glitches.
//   - On all iOS versions: MT5-style live floating P/L label on the Trade tab
//     and native `UITabBar` hiding for Chart fullscreen, search, & trade sheets.
// ============================================================================

import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import { usePathname, useRouter } from 'expo-router';
import type { NativeTabs as NativeTabsComponent } from 'expo-router/native-tabs';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ViewStyle } from 'react-native';

import {
  TAB_PNL_DOWN_COLOR,
  useTradeTabFloatingPnlValue,
} from '../../features/trade/TradeTabFloatingPnl';
import { useUIState } from '../../state/uiState';
import { useUserPreferences } from '../../state/userPreferences';
import { preloadChartScreenModule } from '../../features/chart/ChartScreen';
import { prefetchChartSelectionHistory } from '../../utils/navigationPrefetch';
import { scheduleIdleWork } from '../../utils/startupScheduler';
import { fmt } from '../../utils/format';
import { forceClearIosScrollPause } from '../../utils/iosScrollPauseState';
import {
  invalidatePendingSidebarTabNavigation,
  registerSidebarTabNavigationHandler,
  type SidebarMountedTabPath,
} from '../components/sidebarDrawerController';
import { setFastTabActualRoute, setIosNativeTabsActive } from './fastTabVisualController';

export type IosNativeLiquidGlassTabsProps = {
  NativeTabs: typeof NativeTabsComponent;
  isLiquidGlass?: boolean;
  isDark: boolean;
  containerBg: string;
  activeColor: string;
  profitColor: string;
  hidden: boolean;
  disableHiddenAnimation?: boolean;
  tabBarHeight: number;
  chartContentStyle?: ViewStyle;
  labels: {
    quotes: string;
    chart: string;
    trade: string;
    history: string;
    settings: string;
  };
};

/**
 * Keeps `fastTabVisualController` synced with the active pathname without
 * subscribing `IosNativeLiquidGlassTabs` (and all 5 `<NativeTabs.Trigger>`
 * children + `iosAppearances`) to `usePathname()` re-renders on every switch.
 */
const IosNativeTabsPathnameSync = memo(function IosNativeTabsPathnameSync() {
  const pathname = usePathname();

  useEffect(() => {
    setFastTabActualRoute(pathname);
  }, [pathname]);

  return null;
});

type TradeTabPnlDisplay = {
  text: string | null;
  sign: -1 | 0 | 1;
};

const IOS_NATIVE_TRADE_PNL_MIN_COMMIT_INTERVAL_MS = 100;

/**
 * Isolates live floating-P/L subscription outside `IosNativeLiquidGlassTabs`
 * and throttles/dedupes commits to formatted display changes (max ~10 Hz while
 * active, immediate on open/flat transitions) so high-frequency ticks never
 * re-render all 5 `<NativeTabs.Trigger>` elements per tick.
 */
const IosNativeTradeTabPnlSubscriber = memo(function IosNativeTradeTabPnlSubscriber({
  onDisplayChange,
}: {
  onDisplayChange: (next: TradeTabPnlDisplay) => void;
}) {
  const floatingPnl = useTradeTabFloatingPnlValue();
  const nextText = floatingPnl !== null ? fmt.pnlPrecise(floatingPnl) : null;
  const nextSign: -1 | 0 | 1 = floatingPnl === null ? 0 : floatingPnl >= 0 ? 1 : -1;

  const lastCommittedRef = useRef<TradeTabPnlDisplay>({ text: null, sign: 0 });
  const lastCommittedAtRef = useRef(0);
  const pendingDisplayRef = useRef<TradeTabPnlDisplay | null>(null);
  const throttleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDisplayChangeRef = useRef(onDisplayChange);
  onDisplayChangeRef.current = onDisplayChange;

  useEffect(() => {
    const prev = lastCommittedRef.current;
    if (prev.text === nextText && prev.sign === nextSign) {
      pendingDisplayRef.current = null;
      return;
    }

    const nextDisplay: TradeTabPnlDisplay = { text: nextText, sign: nextSign };
    const isStructuralTransition = (prev.text === null) !== (nextText === null);
    const now = Date.now();
    const elapsed = now - lastCommittedAtRef.current;

    if (isStructuralTransition || elapsed >= IOS_NATIVE_TRADE_PNL_MIN_COMMIT_INTERVAL_MS) {
      if (throttleTimerRef.current !== null) {
        clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }
      pendingDisplayRef.current = null;
      lastCommittedRef.current = nextDisplay;
      lastCommittedAtRef.current = now;
      onDisplayChangeRef.current(nextDisplay);
      return;
    }

    pendingDisplayRef.current = nextDisplay;
    if (throttleTimerRef.current === null) {
      const waitMs = Math.max(16, IOS_NATIVE_TRADE_PNL_MIN_COMMIT_INTERVAL_MS - elapsed);
      throttleTimerRef.current = setTimeout(() => {
        throttleTimerRef.current = null;
        const pending = pendingDisplayRef.current;
        pendingDisplayRef.current = null;
        if (!pending) return;
        const currentCommitted = lastCommittedRef.current;
        if (currentCommitted.text === pending.text && currentCommitted.sign === pending.sign) {
          return;
        }
        lastCommittedRef.current = pending;
        lastCommittedAtRef.current = Date.now();
        onDisplayChangeRef.current(pending);
      }, waitMs);
    }
  }, [nextSign, nextText]);

  useEffect(
    () => () => {
      if (throttleTimerRef.current !== null) {
        clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }
    },
    [],
  );

  return null;
});

export const IosNativeLiquidGlassTabs = memo(function IosNativeLiquidGlassTabs({
  NativeTabs,
  isLiquidGlass = true,
  isDark,
  containerBg,
  activeColor,
  profitColor,
  hidden,
  disableHiddenAnimation = false,
  tabBarHeight,
  chartContentStyle,
  labels,
}: IosNativeLiquidGlassTabsProps) {
  const router = useRouter();
  const [tradePnlDisplay, setTradePnlDisplay] = useState<TradeTabPnlDisplay>({
    text: null,
    sign: 0,
  });

  // Mark native iOS UITabBarController active while mounted so SidebarDrawer dispatches
  // tab switches cleanly against Apple's built-in UITabBarController.
  useEffect(() => {
    setIosNativeTabsActive(true);
    return () => {
      setIosNativeTabsActive(false);
    };
  }, []);

  // Keep Sidebar Drawer tab links working identically against native UITabBarController.
  useEffect(
    () =>
      registerSidebarTabNavigationHandler((path: SidebarMountedTabPath) => {
        forceClearIosScrollPause();
        router.navigate(path);
      }),
    [router],
  );

  const latestTabPressRevisionRef = useRef(0);
  const cancelPendingChartPrefetchRef = useRef<(() => void) | null>(null);

  useEffect(
    () => () => {
      cancelPendingChartPrefetchRef.current?.();
      cancelPendingChartPrefetchRef.current = null;
    },
    [],
  );

  const handleNativeTabPress = useCallback((routeName?: string) => {
    const pressRevision = latestTabPressRevisionRef.current + 1;
    latestTabPressRevisionRef.current = pressRevision;
    cancelPendingChartPrefetchRef.current?.();
    cancelPendingChartPrefetchRef.current = null;

    invalidatePendingSidebarTabNavigation();
    forceClearIosScrollPause();
    useUIState.getState().hideActionSheet();
    if (routeName === 'chart') {
      preloadChartScreenModule();
      // Defer candle-history prefetch to an idle slice off the tap frame and cancel
      // if the user taps another tab during rapid Quotes <-> Chart <-> Settings sweeps.
      cancelPendingChartPrefetchRef.current = scheduleIdleWork(() => {
        cancelPendingChartPrefetchRef.current = null;
        if (latestTabPressRevisionRef.current !== pressRevision) {
          return;
        }
        const preferences = useUserPreferences.getState();
        if (preferences.chartSymbol && preferences.chartTimeframe) {
          void prefetchChartSelectionHistory(
            preferences.chartSymbol,
            preferences.chartTimeframe,
          );
        }
      }, { timeoutMs: 500 });
    }
  }, []);

  const screenListeners = useCallback(
    ({ route }: { route?: { name?: string } }) => ({
      tabPress: () => handleNativeTabPress(route?.name),
    }),
    [handleNativeTabPress],
  );

  const unstableNativeProps = useMemo(
    () => ({
      colorScheme: (isDark ? 'dark' : 'light') as 'dark' | 'light',
      nativeContainerStyle: { backgroundColor: containerBg },
    }),
    [containerBg, isDark],
  );

  // Crisp native UIKit UITabBar appearance for iOS 16.4–18; left undefined on iOS 26+
  // so Apple's built-in WindowServer Liquid Glass material renders completely untouched.
  const classicIosBlurEffect = !isLiquidGlass
    ? (isDark ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight')
    : undefined;
  const classicIosBackgroundColor = !isLiquidGlass
    ? (isDark ? 'rgba(18, 18, 18, 0.92)' : 'rgba(255, 255, 255, 0.92)')
    : undefined;
  const classicIosShadowColor = !isLiquidGlass
    ? (isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.08)')
    : undefined;

  // MT5 parity: show live floating P/L on the Trade tab while positions are open;
  // restore the localized "Trade" label when flat. Derive the sign color first so
  // `tradeSelectedLabelStyle` only changes on profit/loss/flat transitions and never
  // rebuilds `UITabBarAppearance` on every price tick.
  const tradeLabel = tradePnlDisplay.text !== null ? tradePnlDisplay.text : labels.trade;
  const tradePnlColor =
    tradePnlDisplay.sign === 0
      ? undefined
      : tradePnlDisplay.sign > 0
        ? profitColor
        : TAB_PNL_DOWN_COLOR;
  const tradeSelectedLabelStyle = useMemo(
    () => (tradePnlColor ? { color: tradePnlColor } : undefined),
    [tradePnlColor],
  );

  // Memoize the 4 non-Trade triggers and Trade icon so throttled P/L commits never
  // allocate fresh element subtrees for Quotes, Chart, History, or Settings.
  const quotesTrigger = useMemo(
    () => (
      <NativeTabs.Trigger name="quotes" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'arrow.up.arrow.down', selected: 'arrow.up.arrow.down' }}
        />
        <NativeTabs.Trigger.Label>{labels.quotes}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    ),
    [NativeTabs, labels.quotes],
  );

  const chartTrigger = useMemo(
    () => (
      <NativeTabs.Trigger
        name="chart"
        disableAutomaticContentInsets
        contentStyle={chartContentStyle}
      >
        <NativeTabs.Trigger.Icon
          sf={{ default: 'chart.bar', selected: 'chart.bar.fill' }}
        />
        <NativeTabs.Trigger.Label>{labels.chart}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    ),
    [NativeTabs, chartContentStyle, labels.chart],
  );

  const tradeIcon = useMemo(
    () => (
      <NativeTabs.Trigger.Icon
        sf={{ default: 'chart.line.uptrend.xyaxis', selected: 'chart.line.uptrend.xyaxis' }}
      />
    ),
    [NativeTabs],
  );

  const historyTrigger = useMemo(
    () => (
      <NativeTabs.Trigger name="history" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'clock', selected: 'clock.fill' }}
        />
        <NativeTabs.Trigger.Label>{labels.history}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    ),
    [NativeTabs, labels.history],
  );

  const settingsTrigger = useMemo(
    () => (
      <NativeTabs.Trigger name="settings" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'gearshape', selected: 'gearshape.fill' }}
        />
        <NativeTabs.Trigger.Label>{labels.settings}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    ),
    [NativeTabs, labels.settings],
  );

  // Omit static `iconColor` / `labelStyle` overrides so Apple's built-in iOS 26 Liquid Glass
  // applies authentic adaptive luminance vibrancy (and iOS 16–18 uses native UIKit system
  // unselected label/icon tinting) while `tintColor` drives our trading blue active highlight.
  return (
    <BottomTabBarHeightContext.Provider value={tabBarHeight}>
      <IosNativeTabsPathnameSync />
      <IosNativeTradeTabPnlSubscriber onDisplayChange={setTradePnlDisplay} />
      <NativeTabs
        backBehavior="initialRoute"
        tintColor={activeColor}
        blurEffect={classicIosBlurEffect}
        backgroundColor={classicIosBackgroundColor}
        shadowColor={classicIosShadowColor}
        disableTransparentOnScrollEdge={!isLiquidGlass ? true : undefined}
        hidden={hidden}
        disableHiddenAnimation={disableHiddenAnimation}
        minimizeBehavior="never"
        sidebarAdaptable={false}
        screenListeners={screenListeners}
        unstable_nativeProps={unstableNativeProps}
      >
        {quotesTrigger}
        {chartTrigger}

        <NativeTabs.Trigger name="trade" disableAutomaticContentInsets>
          {tradeIcon}
          <NativeTabs.Trigger.Label selectedStyle={tradeSelectedLabelStyle}>
            {tradeLabel}
          </NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>

        {historyTrigger}
        {settingsTrigger}
      </NativeTabs>
    </BottomTabBarHeightContext.Provider>
  );
});
