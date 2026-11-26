// ============================================================================
// FILE: src/ui/navigation/IosNativeLiquidGlassTabs.tsx
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Renders Apple's REAL built-in iOS 26 Liquid Glass `UITabBarController`
//   via `expo-router/native-tabs` (`react-native-screens` `RNSTabsHostIOS`)
//   when running on iOS 26+ with an Xcode 26+ binary.
//
//   This gives the app the authentic system-built-in iOS 26 Liquid Glass tab
//   bar (identical to Apple Photos, Music, App Store, and Rapido):
//     - Real WindowServer optical refraction & liquid lens magnification
//     - Real native live blue highlight while gliding without lifting finger
//     - Real native Apple Taptic Engine haptics
//     - Real native Dark / Light Liquid Glass switching via `colorScheme`
//     - MT5-style live floating P/L label on the Trade tab when positions open
//     - Native `UITabBar` hiding for Chart fullscreen, search, & trade sheets
// ============================================================================

import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import { usePathname, useRouter } from 'expo-router';
import type { NativeTabs as NativeTabsComponent } from 'expo-router/native-tabs';
import { memo, useCallback, useEffect, useMemo } from 'react';
import type { ViewStyle } from 'react-native';

import {
  TAB_PNL_DOWN_COLOR,
  useTradeTabFloatingPnlValue,
} from '../../features/trade/TradeTabFloatingPnl';
import { useUIState } from '../../state/uiState';
import { useUserPreferences } from '../../state/userPreferences';
import { preloadChartScreenModule } from '../../features/chart/ChartScreen';
import { prefetchChartSelectionHistory } from '../../utils/navigationPrefetch';
import { fmt } from '../../utils/format';
import { forceClearIosScrollPause } from '../../utils/iosScrollPauseState';
import {
  registerSidebarTabNavigationHandler,
  type SidebarMountedTabPath,
} from '../components/sidebarDrawerController';
import { setFastTabActualRoute } from './fastTabVisualController';

export type IosNativeLiquidGlassTabsProps = {
  NativeTabs: typeof NativeTabsComponent;
  isDark: boolean;
  containerBg: string;
  activeColor: string;
  profitColor: string;
  hidden: boolean;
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

export const IosNativeLiquidGlassTabs = memo(function IosNativeLiquidGlassTabs({
  NativeTabs,
  isDark,
  containerBg,
  activeColor,
  profitColor,
  hidden,
  tabBarHeight,
  chartContentStyle,
  labels,
}: IosNativeLiquidGlassTabsProps) {
  const router = useRouter();
  const pathname = usePathname();
  const floatingPnl = useTradeTabFloatingPnlValue();

  // Keep Sidebar Drawer tab links working identically against native UITabBarController.
  useEffect(
    () =>
      registerSidebarTabNavigationHandler((path: SidebarMountedTabPath) => {
        router.navigate(path);
      }),
    [router],
  );

  // Keep `fastTabVisualController` synced with the active pathname for sidebar/route helpers.
  useEffect(() => {
    setFastTabActualRoute(pathname);
  }, [pathname]);

  const handleNativeTabPress = useCallback((routeName?: string) => {
    forceClearIosScrollPause();
    useUIState.getState().hideActionSheet();
    if (routeName === 'chart') {
      preloadChartScreenModule();
      const preferences = useUserPreferences.getState();
      if (preferences.chartSymbol && preferences.chartTimeframe) {
        void prefetchChartSelectionHistory(
          preferences.chartSymbol,
          preferences.chartTimeframe,
        );
      }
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

  // MT5 parity: show live floating P/L on the Trade tab while positions are open;
  // restore the localized "Trade" label when flat. Derive the sign color first so
  // `tradeSelectedLabelStyle` only changes on profit/loss/flat transitions and never
  // rebuilds `UITabBarAppearance` on every 500ms price tick.
  const tradeLabel = floatingPnl !== null ? fmt.pnlPrecise(floatingPnl) : labels.trade;
  const tradePnlColor =
    floatingPnl === null ? undefined : floatingPnl >= 0 ? profitColor : TAB_PNL_DOWN_COLOR;
  const tradeSelectedLabelStyle = useMemo(
    () => (tradePnlColor ? { color: tradePnlColor } : undefined),
    [tradePnlColor],
  );

  // Omit static `iconColor` / `labelStyle` overrides so Apple's built-in iOS 26 Liquid Glass
  // applies authentic adaptive luminance vibrancy to unselected tabs while `tintColor` drives
  // our trading blue selection and sliding droplet highlight.
  return (
    <BottomTabBarHeightContext.Provider value={tabBarHeight}>
      <NativeTabs
        backBehavior="initialRoute"
        tintColor={activeColor}
        hidden={hidden}
        disableHiddenAnimation={false}
        minimizeBehavior="never"
        sidebarAdaptable={false}
        screenListeners={screenListeners}
        unstable_nativeProps={unstableNativeProps}
      >
        <NativeTabs.Trigger name="quotes" disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon
            sf={{ default: 'arrow.up.arrow.down', selected: 'arrow.up.arrow.down' }}
          />
          <NativeTabs.Trigger.Label>{labels.quotes}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>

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

        <NativeTabs.Trigger name="trade" disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon
            sf={{ default: 'chart.line.uptrend.xyaxis', selected: 'chart.line.uptrend.xyaxis' }}
          />
          <NativeTabs.Trigger.Label selectedStyle={tradeSelectedLabelStyle}>
            {tradeLabel}
          </NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="history" disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon
            sf={{ default: 'clock', selected: 'clock.fill' }}
          />
          <NativeTabs.Trigger.Label>{labels.history}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="settings" disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon
            sf={{ default: 'gearshape', selected: 'gearshape.fill' }}
          />
          <NativeTabs.Trigger.Label>{labels.settings}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
    </BottomTabBarHeightContext.Provider>
  );
});
