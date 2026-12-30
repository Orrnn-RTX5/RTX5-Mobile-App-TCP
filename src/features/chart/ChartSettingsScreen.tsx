// =============================================================================
// FILE: ChartSettingsScreen.tsx
//
// The "Chart Preferences" screen. The user opens it from the chart toolbar (options icon or More
// menu). It usually appears as a layer over the live chart (see ChartSettingsHost.tsx), but it can
// also be opened as its own page. What the user sees, from top to bottom:
// - Top bar with a back arrow and the title "Chart Preferences" (native OS back gestures are
//   handled by the Stack / IosRetainedSlideLayer).
// - CHART CONFIGURATION: links to Chart Schema & Colors, the Chart tab, Price source and Open
//   order mode. These open deeper settings pages that are already built and hidden, so they appear
//   at once (see chartConfigDestinationController.ts).
// - CHART SCALE: "Scroll to last bar" and "Reset vertical scale" (one-time commands for the
//   chart), plus switches for Auto-scale and Vertical movement.
// - SHOW ON CHART: switches for what the chart draws (ticker, OHLC, price lines, grid, trade
//   levels, trade history, buy trades, sell trades...).
// - ALERTS: link to Price Alerts.
// - A note that these settings apply to all trading accounts.
// All values are saved in the user preferences store (useUserPreferences), and the chart reads
// them from there. Main pieces, in order: imports and props type, row lists and icon tables, swipe
// helpers, the ChartSettingsScreen component, the row components (ToggleRow, PreferenceToggleRow,
// ActionPreferenceRow, NavRow), and the styles.
// =============================================================================

// Imports: icons, navigation, React, basic views, the settings store, translation, theme, fast-tap
// helpers, and the controllers that open the deeper settings pages.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  Platform,
  Switch,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../ui/components/Screen';
import { FastPressable } from '../../ui/components/FastPressable';
import {
  safeRouterBack,
  scheduleBackNavigationAfterVisualFrame,
} from '../../utils/navigation';
import { useUserPreferences, type ChartDisplaySettings } from '../../state/userPreferences';
import { useTranslation } from '../../i18n/useTranslation';
import { useUIState, type PendingChartCommand } from '../../state/uiState';
import { GDark, GLight, ThemeColors } from '../../ui/theme/glass';
import { useTheme } from '../../ui/theme/useTheme';
import { useIsDarkTheme } from '../../state/themeMode';
import { runImmediateAction } from '../../utils/actionLatency';
import { navigateMountedSidebarTab } from '../../ui/components/sidebarDrawerController';
import { showFastTabVisual } from '../../ui/navigation/fastTabVisualController';
import {
  showChartConfigDestination,
  type ChartConfigDestination,
} from './chartConfigDestinationController';
import { preloadChartPropertiesScreen } from './ChartConfigDestinationHost';
import {
  TvAutoScaleIcon,
  TvChartConfigIcon,
  TvChartScaleIcon,
  TvLastPriceLineIcon,
  TvPeriodSeparatorsIcon,
  TvRealVolumesIcon,
  TvResetScaleIcon,
  TvScrollToLastBarIcon,
  TvShowOnChartIcon,
  TvTickerBadgeIcon,
  TvTradeHistoryIcon,
  TvTradeLevelsIcon,
} from './components/ChartToolbarIcons';
import {
  CHART_SHOW_ON_CHART_ITEMS,
  type ChartShowOnChartKey,
} from './chartShowOnChart';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

/**
 * Inputs of the screen. All are optional.
 * - hosted: true when the screen lives in the layer over the chart (not as its own page).
 * - hostedActive: true while that layer is visible.
 * - onHostedBack: closes the layer; used by the back arrow when hosted.
 */
export type ChartSettingsScreenProps = Readonly<{
  /** When true, shown from ChartSettingsHost over the live chart. */
  hosted?: boolean;
  hostedActive?: boolean;
  onHostedBack?: () => void;
}>;


// Icon for each "show on chart" trade switch (buy trades, sell trades, SL / TP levels).
const SHOW_ON_CHART_ICONS: Record<ChartShowOnChartKey, keyof typeof Ionicons.glyphMap> = {
  buyTrade: 'trending-up-outline',
  sellTrade: 'trending-down-outline',
  slTpLevels: 'shield-checkmark-outline',
};

// The display switches in the SHOW ON CHART section, in screen order. Each has the saved setting
// name, a title, a short help text and an icon. OHLC = open, high, low and close price of a
// candle. Bid = sell price, Ask = buy price.
const CHART_SETTINGS_DISPLAY_ITEMS: Array<{
  key: keyof ChartDisplaySettings;
  label: string;
  description: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
    { key: 'showTicker', label: 'Show ticker', description: 'Show the symbol ticker on the chart', icon: 'pricetag-outline' },
    { key: 'showOHLC', label: 'Show OHLC', description: 'Show open, high, low, and close values', icon: 'stats-chart-outline' },
    { key: 'showQuickTradingButtons', label: 'Show quick trading buttons', description: 'Show quick buy and sell buttons on the chart', icon: 'flash-outline' },
    { key: 'showLivePriceLine', label: 'Show live price line', description: 'Show the live Bid price line on the chart', icon: 'pulse-outline' },
    { key: 'showAskPriceLine', label: 'Show Ask line', description: 'Show the Ask price line (used for BUY orders and closing SELL positions)', icon: 'trending-up-outline' },
    { key: 'showLastPriceLine', label: 'Show last price line', description: 'Show the last price marker on the chart', icon: 'ellipse-outline' },
    { key: 'showGrid', label: 'Show grid', description: 'Show the chart grid lines', icon: 'grid-outline' },
    { key: 'periodSeparators', label: 'Period separators', description: 'Show period separator lines', icon: 'reorder-three-outline' },
    { key: 'showTickVolumes', label: 'Show tick volumes', description: 'Show tick volume bars at the bottom of the chart', icon: 'bar-chart-outline' },
    { key: 'showRealVolumes', label: 'Show real volumes', description: 'Show real exchange volume bars at the bottom of the chart', icon: 'podium-outline' },
    { key: 'showObjectDescriptions', label: 'Show object descriptions', description: 'Show labels for chart objects', icon: 'text-outline' },
    { key: 'showTradeLevels', label: 'Show trade levels', description: 'Show trade level lines on the chart', icon: 'shield-checkmark-outline' },
    {
      key: 'showTradeHistory',
      label: 'Show trade history',
      description: 'Show completed trade entry and exit arrows with a dotted connecting line',
      icon: 'git-compare-outline',
    },
  ];

// Bespoke institutional vector icons for SHOW ON CHART rows where generic Ionicons read unclearly
// (e.g. price tag, empty circle, hamburger menu, podium, shield, git compare).
const SHOW_ON_CHART_CUSTOM_ICONS: Partial<
  Record<keyof ChartDisplaySettings, React.ComponentType<{ color: string; size?: number }>>
> = {
  showTicker: TvTickerBadgeIcon,
  showLastPriceLine: TvLastPriceLineIcon,
  periodSeparators: TvPeriodSeparatorsIcon,
  showRealVolumes: TvRealVolumesIcon,
  showTradeLevels: TvTradeLevelsIcon,
  showTradeHistory: TvTradeHistoryIcon,
};

// Display switches that are linked to a "show on chart" setting. "Show trade levels" and "SL/TP
// levels" are the same thing, so both are kept in step.
const CHART_DISPLAY_TO_SHOW_ON_CHART_KEY: Partial<Record<keyof ChartDisplaySettings, ChartShowOnChartKey>> = {
  showTradeLevels: 'slTpLevels',
};

// The trade switches to list (buy and sell trades). SL / TP is left out because "Show trade
// levels" above already controls it.
const CHART_TRADE_VISIBILITY_ITEMS = CHART_SHOW_ON_CHART_ITEMS.filter(
  (item) => item.key !== 'slTpLevels',
);

const IOS_CHART_CONFIG_ROUTES: Readonly<Record<ChartConfigDestination, string>> = {
  'schema-colors': '/chart/schema-colors',
  'price-source': '/chart/price-source',
  'open-order-mode': '/chart/open-order-mode',
  alerts: '/chart/alerts',
};

// Frame-0 above-the-fold switch budget: mounting the top 5 SHOW ON CHART rows (plus the 4
// Configuration rows and 4 Scale rows above them) fills 100% of mobile phone viewports on Frame 0
// while deferring the remaining 10 off-screen native Switch views until right after the ~220ms
// entrance slide settles — eliminating tap-frame jank on both Android and 120Hz iOS ProMotion.
const CHART_SETTINGS_INITIAL_DISPLAY_ROWS_PHONE = 5;
const CHART_SETTINGS_INITIAL_DISPLAY_ROWS_TABLET = 9;
const CHART_SETTINGS_BELOW_FOLD_DEFER_MS = 235;

/**
 * Screen where users can toggle various chart visual preferences (OHLC, grid, trade levels, volumes) and configure chart behaviors.
 */
export function ChartSettingsScreen({
  hosted = false,
  hostedActive = false,
  onHostedBack,
}: ChartSettingsScreenProps = {}) {
  // t() translates a text into the user's language.
  const { t } = useTranslation();

  // When hosted but inactive, freeze theme so light/dark toggles stay cheap.
  const themeActive = !hosted || hostedActive;

  // Theme colors, dark mode, safe area sizes (space for the notch) and styles. useMemo = remembers
  // a calculated value and only recalculates when the listed inputs change.
  const T = useTheme({ active: themeActive });
  const isDark = useIsDarkTheme({ active: themeActive });
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  // Mount below-the-fold SHOW ON CHART switches strictly after the entrance animation completes
  // so neither Android's native-driver glide nor iOS's UIKit slide drops a single frame.
  const [belowFoldReady, setBelowFoldReady] = useState(Platform.OS === 'web');
  useEffect(() => {
    if (belowFoldReady) return undefined;
    const timer = setTimeout(() => {
      setBelowFoldReady(true);
      // Quietly warm the ChartPropertiesScreen module once Chart Preferences settles (never on cold
      // start) so tapping "Chart Schema & Colors" has 0ms synchronous module-require lag.
      preloadChartPropertiesScreen();
    }, CHART_SETTINGS_BELOW_FOLD_DEFER_MS);
    return () => clearTimeout(timer);
  }, [belowFoldReady]);

  const initialDisplayRowCount =
    windowHeight >= 960
      ? CHART_SETTINGS_INITIAL_DISPLAY_ROWS_TABLET
      : CHART_SETTINGS_INITIAL_DISPLAY_ROWS_PHONE;

  // Read the saved chart settings, and the functions that change them. Each line only redraws this
  // screen when its own value changes.
  const priceSource = useUserPreferences((s) => s.priceSource);
  const openOrderMode = useUserPreferences((s) => s.openOrderMode);
  const chartVerticalScrollingLocked = useUserPreferences((s) => s.chartVerticalScrollingLocked);
  const chartAutoScaleEnabled = useUserPreferences((s) => s.chartAutoScaleEnabled);
  const chartDisplay = useUserPreferences((s) => s.chartDisplay);
  const chartShowOnChart = useUserPreferences((s) => s.chartShowOnChart);
  const setChartVerticalScrollingLocked = useUserPreferences((s) => s.setChartVerticalScrollingLocked);
  const setChartAutoScaleEnabled = useUserPreferences((s) => s.setChartAutoScaleEnabled);
  const setChartDisplaySetting = useUserPreferences((s) => s.setChartDisplaySetting);
  const setChartShowOnChartItem = useUserPreferences((s) => s.setChartShowOnChartItem);

  // Puts a one-time command (like "scroll to last bar") in a queue that the chart runs when it is
  // visible.
  const queueChartCommand = useUIState((s) => s.queueChartCommand);

  // useCallback = keeps the same function between redraws so children do not redraw for nothing.
  /**
   * Closes Chart Preferences and returns to the live chart.
   * Hosted path: hide the retained layer in this press turn (no stack pop / no chart re-mount lag).
   * Route path: defer the stack pop one visual frame so chrome does not freeze.
   */
  const handleReturnToChart = useCallback(() => {
    // Shown as a layer over the chart: just hide the layer.
    if (hosted && onHostedBack) {
      onHostedBack();
      return;
    }

    // On iOS and Android native stack, pop immediately so the OS built-in transition starts on Frame 0.
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      safeRouterBack(router, '/(tabs)/chart');
      return;
    }

    // Shown as its own page: go back one page after the next frame is drawn.
    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, '/(tabs)/chart');
    });
  }, [hosted, onHostedBack]);

  // Shows one of the deeper settings pages over this screen. The label names the action for the
  // tap speed measurement.
  /**
   * Sidebar-style: reveal a pre-mounted configuration screen in this tap turn on Android/hosted;
   * on iOS native stack, push the real UINavigationController route for native push/pop & swipe-back.
   */
  const openConfigDestination = useCallback((destination: ChartConfigDestination, label: string) => {
    runImmediateAction(`chart.config.${label}.open`, () => {
      if (!hosted && (Platform.OS === 'ios' || Platform.OS === 'android')) {
        router.push(IOS_CHART_CONFIG_ROUTES[destination] as any);
        return;
      }
      showChartConfigDestination(destination);
    });
  }, [hosted]);

  // Row handler: open the Chart Schema & Colors page.
  const handleOpenSchemaColors = useCallback(() => {
    openConfigDestination('schema-colors', 'schemaColors');
  }, [openConfigDestination]);

  // Open the Price source page (bid or ask prices on the chart).
  const handleOpenPriceSource = useCallback(() => {
    openConfigDestination('price-source', 'priceSource');
  }, [openConfigDestination]);

  // Open the Open order mode page.
  const handleOpenOrderMode = useCallback(() => {
    openConfigDestination('open-order-mode', 'openOrderMode');
  }, [openConfigDestination]);

  /** Chart row: flip the retained Chart tab instantly (same as sidebar tabs). */
  const handleOpenChartTab = useCallback(() => {
    runImmediateAction('chart.config.chartTab.open', () => {
      // Hosted Preferences sits over the live chart — hide it first for an instant return.
      if (hosted && onHostedBack) {
        onHostedBack();
      }

      // Show the Chart tab at once. If the tab screen is not mounted yet, use normal navigation.
      showFastTabVisual('chart');
      if (!navigateMountedSidebarTab('/chart')) {
        router.push('/(tabs)/chart');
      }
    });
  }, [hosted, onHostedBack]);

  // Is a display switch on? A linked switch reads its "show on chart" value instead.
  const getChartDisplaySettingEnabled = useCallback(
    (key: keyof ChartDisplaySettings) => {
      const linkedShowOnChartKey = CHART_DISPLAY_TO_SHOW_ON_CHART_KEY[key];
      if (linkedShowOnChartKey) {
        return chartShowOnChart[linkedShowOnChartKey];
      }

      return Boolean(chartDisplay[key]);
    },
    [chartDisplay, chartShowOnChart],
  );

  /**
   * Toggles a specific display setting (like OHLC, grid, ticker) within the user's chart display preferences.
   */
  const handleToggleChartDisplaySetting = useCallback(
    (key: keyof ChartDisplaySettings, value: boolean) => {
      // Save the switch. If it is linked to a "show on chart" setting, save that too.
      setChartDisplaySetting(key, value);
      const linkedShowOnChartKey = CHART_DISPLAY_TO_SHOW_ON_CHART_KEY[key];
      if (linkedShowOnChartKey) {
        setChartShowOnChartItem(linkedShowOnChartKey, value);
      }
    },
    [setChartDisplaySetting, setChartShowOnChartItem],
  );

  const handleToggleChartAutoScale = useCallback(
    (enabled: boolean) => {
      setChartAutoScaleEnabled(enabled);
      // Turning Auto-scale ON symmetrically locks manual vertical panning so both switches
      // never stay ON together and re-enabling Vertical movement takes a single tap.
      if (enabled && !chartVerticalScrollingLocked) {
        setChartVerticalScrollingLocked(true);
      }
    },
    [chartVerticalScrollingLocked, setChartAutoScaleEnabled, setChartVerticalScrollingLocked],
  );

  /**
   * Toggles whether the user can scroll the chart freely along the vertical price axis.
   */
  const handleToggleChartVerticalMovement = useCallback(
    (enabled: boolean) => {
      // The switch says "movement allowed", but the setting is saved as "locked", so flip it.
      setChartVerticalScrollingLocked(!enabled);
      // Turning Vertical movement ON must disable Auto-scale if it was active so manual up/down
      // panning works immediately instead of remaining silently blocked by Auto-scale.
      if (enabled && chartAutoScaleEnabled) {
        setChartAutoScaleEnabled(false);
      }
    },
    [chartAutoScaleEnabled, setChartAutoScaleEnabled, setChartVerticalScrollingLocked],
  );

  // Save a buy trade or sell trade switch.
  /**
   * Toggles whether trade-specific UI elements (like SL/TP levels, open positions, history) are rendered directly on the chart.
   */
  const handleToggleShowOnChart = useCallback(
    (key: ChartShowOnChartKey, value: boolean) => {
      setChartShowOnChartItem(key, value);
    },
    [setChartShowOnChartItem],
  );

  /**
   * Executes a global chart command (such as reverting to default settings or clearing drawings).
   */
  const handleRunChartCommand = useCallback(
    (command: PendingChartCommand) => {
      // Queue the command and go back to the chart, where it runs.
      queueChartCommand(command);
      handleReturnToChart();
    },
    [handleReturnToChart, queueChartCommand],
  );

  const sectionIconColor = isDark ? '#94A3B8' : '#64748B';
  const rowIconColor = isDark ? '#94A3B8' : '#64748B';

  return (
    // The whole screen. Native Stack edge swipe-back / Android predictive back & header Back button handle returning.
    <Screen style={styles.screen}>
      <View style={styles.swipeHost}>
        {/* Top bar, pushed below the phone's status bar. */}
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
          <View style={styles.headerRow}>
            {/* Back arrow. It reacts as soon as the finger touches it, so going back feels instant. */}
            <FastPressable
              onPress={handleReturnToChart}
              activateOnPressIn
              activateOnTouchStart
              unstable_pressDelay={0}
              latencyLabel="chartSettings.back"
              hitSlop={16}
              style={styles.headerBackBtn}
            >
              <Ionicons name="arrow-back" size={24} color={isDark ? '#F8FAFC' : '#0F172A'} />
            </FastPressable>

            {/* Title in the middle. */}
            <View style={styles.headerTitleWrap} pointerEvents="none">
              <Text style={styles.headerTitle} numberOfLines={1}>{t('Chart Preferences')}</Text>
            </View>

            {/* Empty box the same size as the back arrow, so the title stays centred. */}
            <View style={styles.headerBackBtn} />
          </View>
        </View>

        {/* Scrollable list of all settings. */}
        <ScrollView
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          style={styles.scroll}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >



          {/* CHART CONFIGURATION section title. */}
          <View style={styles.sectionHeader}>
            <TvChartConfigIcon size={15} color={sectionIconColor} />
            <Text style={styles.sectionTitle}>{t('CHART CONFIGURATION')}</Text>
          </View>

          {/* Links to the deeper settings pages. */}
          <View style={styles.card}>
            {/* Chart Schema & Colors page. */}
            <NavRow
              label="Chart Schema & Colors"
              value=""
              onPress={handleOpenSchemaColors}
              styles={styles}
            />
            <View style={styles.separator} />

            {/* Chart: goes to the Chart tab. */}
            <NavRow
              label="Chart"
              value="RTX-5"
              onPress={handleOpenChartTab}
              styles={styles}
            />
            <View style={styles.separator} />

            {/* Price source: shows whether the chart uses bid or ask prices. */}
            <NavRow
              label="Price source"
              value={priceSource === 'bid' ? t('Bid prices') : t('Ask prices')}
              onPress={handleOpenPriceSource}
              styles={styles}
            />
            <View style={styles.separator} />

            {/* Open order mode: shows the current mode. */}
            <NavRow
              label="Open order mode"
              value={t(openOrderMode)}
              onPress={handleOpenOrderMode}
              styles={styles}
            />
          </View>

          {/* CHART SCALE section. */}
          <View style={styles.sectionHeader}>
            <TvChartScaleIcon size={15} color={sectionIconColor} />
            <Text style={styles.sectionTitle}>{t('CHART SCALE')}</Text>
          </View>
          <View style={styles.card}>
            {/* Command: move the chart to the newest candle. */}
            <ActionPreferenceRow
              title="Scroll to last bar"
              description="Move the chart to the newest candle"
              iconName="arrow-forward-outline"
              customIcon={<TvScrollToLastBarIcon size={17} color={rowIconColor} />}
              onPress={() => handleRunChartCommand('scrollToLastBar')}
              styles={styles}
              isDark={isDark}
              latencyLabel="chartSettings.scrollToLastBar"
            />
            <View style={styles.separator} />

            {/* Command: fit the price scale again. */}
            <ActionPreferenceRow
              title="Reset vertical scale"
              description="Fit the vertical price scale again"
              iconName="refresh-outline"
              customIcon={<TvResetScaleIcon size={17} color={rowIconColor} />}
              onPress={() => handleRunChartCommand('resetVerticalScale')}
              styles={styles}
              isDark={isDark}
              latencyLabel="chartSettings.resetVerticalScale"
            />
            <View style={styles.separator} />

            {/* Switch: keep the price scale fitted to the visible prices. */}
            <PreferenceToggleRow
              title="Auto-scale"
              description="Keep the vertical scale fitted to visible prices"
              iconName="resize-outline"
              customIcon={<TvAutoScaleIcon size={17} color={rowIconColor} />}
              enabled={chartAutoScaleEnabled}
              isDark={isDark}
              onValueChange={handleToggleChartAutoScale}
              styles={styles}
              latencyLabel="chartSettings.autoScale"
            />
            <View style={styles.separator} />

            {/* Switch: allow moving the chart up and down by hand. The lock icon changes with it. */}
            <PreferenceToggleRow
              title="Vertical movement"
              description="Allow manual up and down chart movement"
              iconName={chartVerticalScrollingLocked ? 'lock-closed-outline' : 'lock-open-outline'}
              enabled={!chartVerticalScrollingLocked}
              isDark={isDark}
              onValueChange={handleToggleChartVerticalMovement}
              styles={styles}
              latencyLabel="chartSettings.verticalMovement"
            />
          </View>

          {/* SHOW ON CHART section. */}
          <View style={styles.sectionHeader}>
            <TvShowOnChartIcon size={15} color={sectionIconColor} />
            <Text style={styles.sectionTitle}>{t('SHOW ON CHART')}</Text>
          </View>
          <View style={styles.card}>
            {/* One switch row for each display setting, each followed by a thin line. */}
            {CHART_SETTINGS_DISPLAY_ITEMS.map((item) => {
              const index = CHART_SETTINGS_DISPLAY_ITEMS.indexOf(item);
              if (!belowFoldReady && index >= initialDisplayRowCount) {
                return null;
              }
              const CustomRowIcon = SHOW_ON_CHART_CUSTOM_ICONS[item.key];
              return (
                <React.Fragment key={item.key}>
                  <PreferenceToggleRow
                    title={item.label}
                    description={item.description}
                    iconName={item.icon}
                    customIcon={CustomRowIcon ? <CustomRowIcon size={17} color={rowIconColor} /> : undefined}
                    enabled={getChartDisplaySettingEnabled(item.key)}
                    isDark={isDark}
                    onValueChange={(value) => handleToggleChartDisplaySetting(item.key, value)}
                    styles={styles}
                    latencyLabel={`chartSettings.display.${item.key}`}
                  />
                  {(belowFoldReady || index < initialDisplayRowCount - 1) && (
                    <View style={styles.separator} />
                  )}
                </React.Fragment>
              );
            })}

            {/* Then the buy trade and sell trade switches (mounted right after entrance settles). */}
            {belowFoldReady && CHART_TRADE_VISIBILITY_ITEMS.map((item, index) => (
              <React.Fragment key={item.key}>
                <ToggleRow
                  item={item}
                  enabled={chartShowOnChart[item.key]}
                  isDark={isDark}
                  onValueChange={(value) => handleToggleShowOnChart(item.key, value)}
                  styles={styles}
                />
                {index < CHART_TRADE_VISIBILITY_ITEMS.length - 1 && <View style={styles.separator} />}
              </React.Fragment>
            ))}
          </View>

          {/* Small note at the bottom. */}
          <View style={styles.noteRow}>
            <Ionicons name="information-circle-outline" size={13} color={isDark ? '#475569' : '#94A3B8'} />
            <Text style={styles.preferencesNote}>
              {t('Chart preferences are applied to all trading accounts')}
            </Text>
          </View>
        </ScrollView>
      </View>
    </Screen>
  );
}

// Used for the buy trade and sell trade switches.
/**
 * A reusable list row component that renders a label on the left and a switch toggle on the right.
 */
function ToggleRow({
  item,
  enabled,
  isDark,
  onValueChange,
  styles,

  // Types of the inputs: the switch item, its on / off state, theme, change handler and styles.
}: {
  item: (typeof CHART_SHOW_ON_CHART_ITEMS)[number];
  enabled: boolean;
  isDark: boolean;
  onValueChange: (value: boolean) => void;
  styles: ReturnType<typeof makeStyles>;
}) {
  // Translation, the row icon, and the blue color of a switch that is on.
  const { t } = useTranslation();
  const iconName = SHOW_ON_CHART_ICONS[item.key];
  const accentColor = isDark ? '#60A5FA' : '#2563EB';
  const offTrackColor = isDark ? 'rgba(148,163,184,0.24)' : '#CBD5E1';
  const onTrackColor = isDark ? 'rgba(96,165,250,0.42)' : '#BFDBFE';
  const thumbColor = enabled ? accentColor : (isDark ? '#CBD5E1' : '#FFFFFF');

  // On iOS, let the native UISwitch receive touches directly (matching Settings -> One-Click)
  // so iOS renders its native Liquid Glass toggle animation while tapping the left label also toggles.
  if (Platform.OS === 'ios') {
    return (
      <View style={styles.toggleRow}>
        <FastPressable
          style={({ pressed }) => [styles.toggleLeft, pressed && styles.rowPressed]}
          onPress={() => onValueChange(!enabled)}
          unstable_pressDelay={0}
          latencyLabel={`chartSettings.showOnChart.${item.key}`}
        >
          <View style={styles.toggleIconWrap}>
            <Ionicons name={iconName} size={17} color={isDark ? '#94A3B8' : '#64748B'} />
          </View>
          <View style={styles.preferenceToggleText}>
            <Text style={styles.toggleLabel} numberOfLines={2}>{t(item.label)}</Text>
            <Text style={styles.toggleDescription} numberOfLines={2}>{t(item.description)}</Text>
          </View>
        </FastPressable>

        <Switch
          value={enabled}
          onValueChange={onValueChange}
          trackColor={{ false: offTrackColor, true: onTrackColor }}
          thumbColor={thumbColor}
          style={styles.toggleSwitch}
          {...({ activeThumbColor: accentColor, activeTrackColor: onTrackColor, thumbTintColor: thumbColor } as any)}
        />
      </View>
    );
  }

  return (
    // The whole row is the button. It reacts when the finger is lifted (not on touch-down), so
    // scrolling the list never flips a switch by accident.
    <FastPressable
      style={({ pressed }) => [styles.toggleRow, pressed && styles.rowPressed]}
      onPress={() => onValueChange(!enabled)}
      unstable_pressDelay={0}
      latencyLabel={`chartSettings.showOnChart.${item.key}`}
    >
      {/* Left side: round icon, title and help text. */}
      <View style={styles.toggleLeft}>
        <View style={styles.toggleIconWrap}>
          <Ionicons name={iconName} size={17} color={isDark ? '#94A3B8' : '#64748B'} />
        </View>
        <View style={styles.preferenceToggleText}>
          <Text style={styles.toggleLabel} numberOfLines={2}>{t(item.label)}</Text>
          <Text style={styles.toggleDescription} numberOfLines={2}>{t(item.description)}</Text>
        </View>
      </View>

      {/* The on / off switch on the right. It only shows the state; the row handles the tap. */}
      <Switch

        // Row press owns the toggle so iOS/Android never double-fire Switch + row.
        pointerEvents="none"
        value={enabled}
        onValueChange={onValueChange}
        trackColor={{ false: offTrackColor, true: onTrackColor }}
        thumbColor={thumbColor}
        ios_backgroundColor={offTrackColor}
        style={styles.toggleSwitch}
      />
    </FastPressable>
  );
}

// Used for the scale, trading and display switches. Same look and behaviour as the row above, but
// with a title and icon passed in.
/**
 * A specific toggle row tied directly to the global user preferences state, automatically managing updates.
 */
function PreferenceToggleRow({
  title,
  description,
  iconName,
  customIcon,
  enabled,
  isDark,
  onValueChange,
  styles,
  latencyLabel,

  // Types of the inputs. "latencyLabel" names the tap for the speed measurement.
}: {
  title: string;
  description: string;
  iconName: keyof typeof Ionicons.glyphMap;
  customIcon?: React.ReactNode;
  enabled: boolean;
  isDark: boolean;
  onValueChange: (value: boolean) => void;
  styles: ReturnType<typeof makeStyles>;
  latencyLabel: string;
}) {
  // Translation, and the blue color of a switch that is on.
  const { t } = useTranslation();
  const accentColor = isDark ? '#60A5FA' : '#2563EB';
  const offTrackColor = isDark ? 'rgba(148,163,184,0.24)' : '#CBD5E1';
  const onTrackColor = isDark ? 'rgba(96,165,250,0.42)' : '#BFDBFE';
  const thumbColor = enabled ? accentColor : (isDark ? '#CBD5E1' : '#FFFFFF');

  // On iOS, let the native UISwitch receive touches directly (matching Settings -> One-Click)
  // so iOS renders its native Liquid Glass toggle animation while tapping the left label also toggles.
  if (Platform.OS === 'ios') {
    return (
      <View style={styles.preferenceToggleRow}>
        <FastPressable
          style={({ pressed }) => [styles.toggleLeft, pressed && styles.rowPressed]}
          onPress={() => onValueChange(!enabled)}
          unstable_pressDelay={0}
          latencyLabel={latencyLabel}
        >
          <View style={styles.toggleIconWrap}>
            {customIcon ?? <Ionicons name={iconName} size={17} color={isDark ? '#94A3B8' : '#64748B'} />}
          </View>
          <View style={styles.preferenceToggleText}>
            <Text style={styles.preferenceToggleTitle} numberOfLines={2}>{t(title)}</Text>
            <Text style={styles.toggleDescription} numberOfLines={2}>{t(description)}</Text>
          </View>
        </FastPressable>

        <Switch
          value={enabled}
          onValueChange={onValueChange}
          trackColor={{ false: offTrackColor, true: onTrackColor }}
          thumbColor={thumbColor}
          style={styles.toggleSwitch}
          {...({ activeThumbColor: accentColor, activeTrackColor: onTrackColor, thumbTintColor: thumbColor } as any)}
        />
      </View>
    );
  }

  return (
    // The whole row is the button; it reacts when the finger is lifted.
    <FastPressable
      style={({ pressed }) => [styles.preferenceToggleRow, pressed && styles.rowPressed]}
      onPress={() => onValueChange(!enabled)}
      unstable_pressDelay={0}
      latencyLabel={latencyLabel}
    >
      {/* Left side: round icon, title and help text. */}
      <View style={styles.toggleLeft}>
        <View style={styles.toggleIconWrap}>
          {customIcon ?? <Ionicons name={iconName} size={17} color={isDark ? '#94A3B8' : '#64748B'} />}
        </View>
        <View style={styles.preferenceToggleText}>
          <Text style={styles.preferenceToggleTitle} numberOfLines={2}>{t(title)}</Text>
          <Text style={styles.toggleDescription} numberOfLines={2}>{t(description)}</Text>
        </View>
      </View>

      {/* The on / off switch; display only, the row handles the tap. */}
      <Switch

        // Row press owns the toggle so iOS/Android never double-fire Switch + row.
        pointerEvents="none"
        value={enabled}
        onValueChange={onValueChange}
        trackColor={{ false: offTrackColor, true: onTrackColor }}
        thumbColor={thumbColor}
        ios_backgroundColor={offTrackColor}
        style={styles.toggleSwitch}
      />
    </FastPressable>
  );
}

// Used for "Scroll to last bar" and "Reset vertical scale".
/**
 * A specialized row component for executing chart commands or actions rather than just toggling a boolean.
 */
function ActionPreferenceRow({
  title,
  description,
  iconName,
  customIcon,
  onPress,
  styles,
  isDark,
  latencyLabel,

  // Types of the inputs: texts, icon, tap handler, styles, theme and the speed label.
}: {
  title: string;
  description: string;
  iconName: keyof typeof Ionicons.glyphMap;
  customIcon?: React.ReactNode;
  onPress: () => void;
  styles: ReturnType<typeof makeStyles>;
  isDark: boolean;
  latencyLabel: string;
}) {
  const { t } = useTranslation();

  return (
    // The whole row is the button; it reacts when the finger is lifted.
    <FastPressable
      style={({ pressed }) => [styles.preferenceToggleRow, pressed && styles.rowPressed]}
      onPress={onPress}
      latencyLabel={latencyLabel}
    >
      {/* Left side: round icon, title and help text. */}
      <View style={styles.toggleLeft}>
        <View style={styles.toggleIconWrap}>
          {customIcon ?? <Ionicons name={iconName} size={17} color={isDark ? '#94A3B8' : '#64748B'} />}
        </View>
        <View style={styles.preferenceToggleText}>
          <Text style={styles.preferenceToggleTitle} numberOfLines={2}>{t(title)}</Text>
          <Text style={styles.toggleDescription} numberOfLines={2}>{t(description)}</Text>
        </View>
      </View>

      {/* Arrow on the right instead of a switch. */}
      <Ionicons name="chevron-forward" size={16} color={isDark ? '#64748B' : '#94A3B8'} />
    </FastPressable>
  );
}

// Used for the links to deeper settings pages.
/**
 * A navigation row component that acts as a button, navigating the user to a deeper sub-menu (like Chart Colors) when tapped.
 */
function NavRow({
  label,
  value,
  onPress,
  styles,

  // Types of the inputs.
}: {
  label: string;
  value: string;
  onPress: () => void;
  styles: ReturnType<typeof makeStyles>;
}) {
  const { t } = useTranslation();

  return (
    <FastPressable
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      onPress={onPress}
      unstable_pressDelay={0}
      latencyLabel={`chartSettings.nav.${label}`}
    >
      {/* Label on the left; current value (if any) and an arrow on the right. */}
      <Text style={styles.rowLabel}>{t(label)}</Text>
      <View style={styles.navRight}>
        {value !== '' && <Text style={styles.navValue}>{value}</Text>}
        <Ionicons name="chevron-forward" size={16} color="#64748B" />
      </View>
    </FastPressable>
  );
}

// Builds all styles of this screen for one theme.
function createChartSettingsStyles(T: ThemeColors, isDark: boolean) {
  return StyleSheet.create({
    // Screen background, the swipe area, the scroll area and its bottom padding.
    screen: {
      backgroundColor: T.bg,
    },

    swipeHost: {
      flex: 1,
    },

    scroll: {
      flex: 1,
    },

    content: {
      paddingBottom: 40,
    },

    // Top bar with a thin bottom line.
    header: {
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.08)' : '#E3E8F0',
      backgroundColor: T.bg,
    },

    // Top bar row: back arrow, title and spacer side by side.
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },

    // Square tap area for the back arrow (also used for the empty spacer).
    headerBackBtn: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Centred title area and the title text.
    headerTitleWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },

    headerTitle: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    // Section title row (small icon + upper-case text).
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingHorizontal: 20,
      marginTop: 24,
      marginBottom: 10,
    },

    // Small grey upper-case section title text.
    sectionTitle: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
      textTransform: 'uppercase',
    },

    // White / dark rounded card that holds a group of rows, with a soft shadow.
    card: {
      marginHorizontal: 14,
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      borderRadius: 14,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.10)' : '#EEF2F7',
      overflow: 'hidden',
      shadowColor: isDark ? '#000' : '#0F172A',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: isDark ? 0.25 : 0.04,
      shadowRadius: 6,
      elevation: 2,
    },

    // Thin line between rows, starting after the icon.
    separator: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#EEF2F7',
      marginLeft: 56,
    },

    // Link row, and the light grey background while any row is pressed.
    row: {
      minHeight: 56,
      paddingHorizontal: 14,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },

    rowPressed: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)',
    },

    // Buy / sell trade switch rows: icon and text on the left, switch on the right.
    toggleRow: {
      minHeight: 74,
      paddingHorizontal: 14,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },

    // Other switch rows and command rows, same layout.
    preferenceToggleRow: {
      minHeight: 74,
      paddingHorizontal: 14,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },

    // Left side of a row (icon + text). minWidth 0 lets long text wrap instead of pushing the
    // switch out.
    toggleLeft: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minWidth: 0,
    },

    // Text column with the title and help text.
    preferenceToggleText: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },

    // Round grey circle behind each row icon.
    toggleIconWrap: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(148,163,184,0.10)' : '#F1F5F9',
    },

    // Row titles (both kinds of rows).
    toggleLabel: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      lineHeight: 18,
    },

    preferenceToggleTitle: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      lineHeight: 18,
    },

    // Smaller grey help text under a row title.
    toggleDescription: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      lineHeight: 16,
    },

    // Switches are drawn a little smaller than normal.
    toggleSwitch: {
      transform: [{ scaleX: 0.86 }, { scaleY: 0.86 }],
    },

    // Link row label.
    rowLabel: {
      flex: 1,
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
    },

    // Value and arrow on the right of a link row.
    navRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },

    navValue: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: ['tabular-nums'],
    },

    // Bottom note row.
    noteRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 6,
      paddingHorizontal: 20,
      marginTop: 10,
    },

    // Bottom note text.
    preferencesNote: {
      flex: 1,
      color: isDark ? '#475569' : '#94A3B8',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      lineHeight: 18,
    },
  });
}

// Styles for the normal dark and light themes, built once when the app loads, so opening the
// screen does not have to build them again.
const DARK_CHART_SETTINGS_STYLES = createChartSettingsStyles(GDark, true);
const LIGHT_CHART_SETTINGS_STYLES = createChartSettingsStyles(GLight, false);

// Returns the ready-made styles for the normal themes, or builds new ones for any other theme.
function makeStyles(T: ThemeColors, isDark: boolean) {
  if (T === GDark && isDark) return DARK_CHART_SETTINGS_STYLES;
  if (T === GLight && !isDark) return LIGHT_CHART_SETTINGS_STYLES;
  return createChartSettingsStyles(T, isDark);
}
