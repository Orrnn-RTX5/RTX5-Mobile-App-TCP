// =============================================================================
// FILE: ChartAnalyticsScreen.tsx
//
// What this file does:
// The Analytics page of the chart. The user opens it from the chart's "More" menu. It shows
// information about the chart's symbol (for example EURUSD or XAUUSD):
// - Performance Snapshot: how much the price changed over the last hour, day, week, month, year.
// - Daily Range: the live price, today's low and high, where the price sits in that range, and the
//   open, range size, volatility and daily change.
// - High Margin Requirements: time periods when the broker lowers the leverage.
// - A trading signal card, upcoming economic events and latest news.
// The High Margin, events and news cards show three rows and can be opened to show all rows.
//
// Where the data comes from: the live price comes from the quotes WebSocket, candles come from
// the live candle stream, Order Book L2 depth comes from `/api/v2/depth/{symbol}` + WebSocket/TCP
// binary `0x24` streams, and market news comes from `GET /api/v1/news`. Zero mock sample data is
// stored or rendered in this file.
//
// Main pieces, in order:
// 1. Small formatting helpers (time text, news age, decimal precision).
// 2. ChartAnalyticsScreen: reads the route, removes the instant-open cover when drawn, loads live
//    prices/candles/news, renders L2 Depth of Market, and works out daily range & performance.
// 3. The JSX: header, Performance card, Daily Range card, High Margin card, signal card, events
//    card and news card.
// 4. Styles.
//
// Trading words: bid/ask are the sell/buy prices; leverage is how much bigger a trade can be than
// the money used for it; margin is the money the broker holds while a trade is open.
//
// Uses the launch controller (chartActionLaunchController) so that the light copy shown on the tap
// is removed once this page is drawn.
// =============================================================================

// A button that reacts quickly to touches, used here under the usual name for a button.
import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Chart Feature UI: ChartAnalyticsScreen
 * 
 * Renders the advanced analytics panel providing fundamental data, news feeds,
 * high market volatility (HMR) periods, and performance metrics for the active pair.
 */

// Icons, routing, screen focus, React, React Native views, safe-area insets, theme and settings,
// SVG drawing (for the curve), live price and candle hooks, and price formatting helpers.
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, Stack, useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, LayoutAnimation, Linking, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Screen } from '../../ui/components/Screen';
import { useTranslation } from '../../i18n/useTranslation';
import { useIsDarkTheme } from '../../state/themeMode';
import { useUserPreferences } from '../../state/userPreferences';
import { useTheme, ThemeColors } from '../../ui/theme/useTheme';
import { spacing , FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/index';
import { useMarketData } from '../../query/websocket';
import { useLiveCandles } from '../../domain/candles/hooks/useLiveCandles';
import { safeRouterBack } from '../../utils/navigation';
import { formatBackendPrice } from '../../utils/backendPrice';
import { formatBackendDailyChange } from '../../utils/backendDailyChange';
import { scheduleChartActionLaunchCovered } from './chartActionLaunchController';
import {
  BrokerNewsError,
  deriveNewsSymbolCurrencies,
  fetchBrokerNews,
  type BrokerNewsErrorKind,
  type BrokerNewsItem,
} from '../../api/news';
import { DepthOfMarketPanel } from './DepthOfMarketPanel';

// The five periods of the Performance card.
// Performance periods — labels only; values computed dynamically from candle data
const PERF_LABELS = ['Hour', 'Today', 'Week', 'Month', 'Year'] as const;

// Length of each period in minutes (an hour is 60, a day 1440, and so on). "Today" means the last
// 24 hours.
const PERF_CANDLE_COUNTS: Record<string, number> = { Hour: 60, Today: 1440, Week: 10080, Month: 43200, Year: 525600 };

// How many minutes one candle covers on each chart timeframe (M1 = 1 minute, H1 = 1 hour...).
const TIMEFRAME_MINUTES: Record<string, number> = {
  M1: 1,
  M5: 5,
  M15: 15,
  M30: 30,
  H1: 60,
  H4: 240,
  D1: 1440,
  W1: 10080,
  MN: 43200,
};

const NEWS_PREVIEW_COUNT = 3;
const BROKER_NEWS_CACHE_TTL_MS = 60_000;
const DEPTH_PANEL_PRELOAD_MARGIN_PX = 120;

let cachedBrokerNews: { fetchedAt: number; sortedItems: BrokerNewsItem[] } | null = null;

function formatNewsAge(publishedAtMs: number): string {
  if (!publishedAtMs || publishedAtMs <= 0) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - publishedAtMs) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

// Guess for price decimals when the feed sent none: 3 for yen pairs, 5 for others.
// Helper: get decimal precision for symbol
function getDecimals(sym: string): number {
  return sym.toUpperCase().includes('JPY') ? 3 : 5;
}

type AnalyticsDailyRangeCardProps = {
  symbol: string;
  active: boolean;
  low: number;
  high: number;
  open: number;
  candleCurrent: number;
  T: ThemeColors;
  isDark: boolean;
  styles: ReturnType<typeof makeStyles>;
};

// Isolated leaf subscriber for live quote ticks so price updates re-render only the Daily Range
// card rather than the entire Analytics screen, Performance snapshot, DOM, and news list.
const AnalyticsDailyRangeCard = React.memo(function AnalyticsDailyRangeCard({
  symbol,
  active,
  low,
  high,
  open,
  candleCurrent,
  T,
  isDark,
  styles,
}: AnalyticsDailyRangeCardProps) {
  const { t } = useTranslation();
  const liveQuotes = useMarketData(useMemo(() => [symbol], [symbol]), active);
  const liveQuote = liveQuotes[symbol];
  const livePrice = liveQuote?.bid ?? 0;
  const decimals = liveQuote?.digits ?? getDecimals(symbol);

  const current = livePrice || candleCurrent;
  const range = high - low;
  const positionPct = range > 0 ? Math.max(0, Math.min(100, ((current - low) / range) * 100)) : 50;

  const changePct = liveQuote?.changePct;
  const hasDailyChange = typeof changePct === 'number' && Number.isFinite(changePct);
  const isUp = typeof changePct === 'number' && changePct >= 0;
  const accentColor = hasDailyChange ? (isUp ? T.trading.profit : T.trading.sell.primary) : T.textMuted;

  const volatilityPct = current > 0 ? (range / current) * 100 : 0;
  const priceStr = formatBackendPrice(current);

  const zoneLabel = positionPct >= 66 ? t('Upper') : positionPct >= 33 ? t('Mid') : t('Lower');
  const zoneColor = positionPct >= 66
    ? T.trading.buy.primary
    : positionPct >= 33
      ? T.textMuted
      : T.trading.sell.primary;

  return (
    <View style={styles.card}>
      {/* Card title with a "Live" dot in the profit colour. */}
      <View style={styles.rangeHeaderRow}>
        <Text style={styles.cardHeader}>{t('Daily Range')}</Text>
        <View style={styles.rangeLivePill}>
          <View style={styles.rangeLiveDot} />
          <Text style={styles.rangeLiveText}>{t('Live')}</Text>
        </View>
      </View>

      {/* Hero: split-decimal price + signed change pill */}
      <View style={styles.rangeHeroRow}>
        <Text style={styles.rangeHeroPrice} numberOfLines={1} adjustsFontSizeToFit>
          {priceStr}
        </Text>
        <View
          style={[
            styles.rangeChangePill,
            {
              backgroundColor: hasDailyChange ? (isUp ? T.upGlow : 'rgba(239,68,68,0.12)') : 'transparent',
              borderColor: hasDailyChange ? (isUp ? `${T.trading.profit}60` : 'rgba(239,68,68,0.25)') : T.border,
            },
          ]}
        >
          <Ionicons name={hasDailyChange ? (isUp ? 'caret-up' : 'caret-down') : 'remove'} size={11} color={accentColor} />
          <Text style={[styles.rangeChangePillText, { color: accentColor }]}>
            {formatBackendDailyChange(changePct)}
          </Text>
        </View>
      </View>

      {/* Position-in-range row */}
      <View style={styles.rangePositionRow}>
        <Text style={styles.rangePositionLabel}>{t('Position in range')}</Text>
        <View style={styles.rangePositionRight}>
          <Text style={[styles.rangePositionZone, { color: zoneColor }]}>{zoneLabel}</Text>
          <Text style={styles.rangePositionPct}>{positionPct.toFixed(0)}%</Text>
        </View>
      </View>

      {/* Range bar */}
      <View style={styles.rangeBarSection}>
        <View style={styles.rangeBarOuter}>
          <View style={styles.rangeBarTrack}>
            <View style={[styles.rangeBarFill, { width: `${positionPct}%`, backgroundColor: accentColor }]} />
            <View
              style={[
                styles.rangeBarThumb,
                {
                  left: `${positionPct}%`,
                  backgroundColor: accentColor,
                  shadowColor: accentColor,
                  borderColor: isDark ? T.glass2 : '#FFFFFF',
                },
              ]}
            />
          </View>
        </View>

        {/* Low / High labels */}
        <View style={styles.rangeEndpointsRow}>
          <View style={styles.rangeEndpointCol}>
            <Text style={styles.rangeEndpointLabel}>{t('Low')}</Text>
            <Text style={styles.rangeEndpointValue}>{formatBackendPrice(low)}</Text>
          </View>
          <View style={[styles.rangeEndpointCol, { alignItems: 'flex-end' }]}>
            <Text style={styles.rangeEndpointLabel}>{t('High')}</Text>
            <Text style={styles.rangeEndpointValue}>{formatBackendPrice(high)}</Text>
          </View>
        </View>
      </View>

      {/* Premium stats grid: Open / Range / Volatility / Change */}
      <View style={styles.rangeStatsRow}>
        <View style={styles.rangeStatItem}>
          <Text style={styles.rangeStatLabel}>{t('Open')}</Text>
          <Text style={styles.rangeStatValue}>{formatBackendPrice(open)}</Text>
        </View>
        <View style={styles.rangeStatDivider} />
        <View style={styles.rangeStatItem}>
          <Text style={styles.rangeStatLabel}>{t('Range')}</Text>
          <Text style={styles.rangeStatValue}>{range.toFixed(decimals)}</Text>
        </View>
        <View style={styles.rangeStatDivider} />
        <View style={styles.rangeStatItem}>
          <Text style={styles.rangeStatLabel}>{t('Volatility')}</Text>
          <Text style={styles.rangeStatValue}>{volatilityPct.toFixed(2)}%</Text>
        </View>
        <View style={styles.rangeStatDivider} />
        <View style={styles.rangeStatItem}>
          <Text style={styles.rangeStatLabel}>{t('Change')}</Text>
          <Text style={[styles.rangeStatValue, { color: accentColor }]}>{formatBackendDailyChange(changePct)}</Text>
        </View>
      </View>
    </View>
  );
});

/**
 * The Analytics page for one symbol. Route parameters: the symbol and, when opened through the
 * instant-open cover, the launch revision number.
 */
export function ChartAnalyticsScreen() {
  // Read the symbol and the launch revision from the route.
  const { launchRevision, symbol } = useLocalSearchParams<{
    launchRevision?: string;
    symbol: string;
  }>();

  // Router, theme colours, dark mode flag and the space of the phone's status bar.
  const router = useRouter();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // Here: the styles for the current theme.
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  // True while this page is the one on screen. Live data only streams while it is.
  const isScreenFocused = useIsFocused();

  // The launch revision as a number, or undefined when the page was opened another way.
  const parsedLaunchRevision = Number(launchRevision);
  const resolvedLaunchRevision = Number.isFinite(parsedLaunchRevision)
    ? parsedLaunchRevision
    : undefined;

  // useRef = a box that keeps a value between redraws without causing a redraw. Here: whether the
  // page has been laid out, and which launch revision was already handled.
  const launchBodyLaidOutRef = useRef(false);
  const scheduledCoverageRevisionRef = useRef<number | null>(null);

  // useCallback = keeps the same function between redraws so children do not redraw for nothing.
  // Removes the instant-open cover once this page is on screen and laid out (only once per
  // launch).
  const scheduleLaunchCoverageIfReady = useCallback(() => {
    // Not focused yet, not opened through the cover, not laid out yet, or already done: wait.
    if (
      !isScreenFocused
      || resolvedLaunchRevision === undefined
      || !launchBodyLaidOutRef.current
      || scheduledCoverageRevisionRef.current === resolvedLaunchRevision
    ) {
      return;
    }

    // Remember this launch and ask the controller to remove the cover after the next frames.
    scheduledCoverageRevisionRef.current = resolvedLaunchRevision;
    scheduleChartActionLaunchCovered('analytics', resolvedLaunchRevision);
  }, [isScreenFocused, resolvedLaunchRevision]);

  // Called when the page has its size: mark it laid out and try to remove the cover.
  const handleLaunchBodyLayout = useCallback(() => {
    launchBodyLaidOutRef.current = true;
    scheduleLaunchCoverageIfReady();
  }, [scheduleLaunchCoverageIfReady]);

  // useEffect = runs after the screen is drawn and again when the listed values change. Try again
  // when focus or the launch revision changes.
  useEffect(() => {
    scheduleLaunchCoverageIfReady();
  }, [scheduleLaunchCoverageIfReady]);

  const { t } = useTranslation();

  // The symbol to show (EUR/USD when none was given) and the user's chosen chart timeframe.
  const currentSymbol = symbol || 'EUR/USD';
  const chartTimeframe = useUserPreferences((s) => s.chartTimeframe);

  // Live candles of the symbol on the chart's timeframe (only while the page is on screen).
  // ── Live Candles (OHLC) from WebSocket ────────────────────────────
  const { candles } = useLiveCandles(currentSymbol, chartTimeframe, isScreenFocused);

  // Single-pass UTC epoch-day aggregation for Daily Range (zero Date allocations, zero
  // intermediate arrays, no Math.min/max spread stack overflow risk).
  // ── Daily Range data from candles ─────────────────────────────────
  const rangeData = useMemo(() => {
    const count = candles.length;
    if (count === 0) return { low: 0, high: 0, open: 0, current: 0 };

    const latestCandle = candles[count - 1];
    const latestTime = Number(latestCandle.time);
    const latestDayBucket = Number.isFinite(latestTime) ? Math.floor(latestTime / 86400) : NaN;

    let low = Infinity;
    let high = -Infinity;
    let open = latestCandle.open;
    let matchedDay = false;

    if (Number.isFinite(latestDayBucket)) {
      for (let i = 0; i < count; i += 1) {
        const c = candles[i];
        const tSec = Number(c.time);
        if (Number.isFinite(tSec) && Math.floor(tSec / 86400) === latestDayBucket) {
          if (!matchedDay) {
            open = c.open;
            matchedDay = true;
          }
          if (c.low < low) low = c.low;
          if (c.high > high) high = c.high;
        }
      }
    }

    if (!matchedDay) {
      open = candles[0].open;
      for (let i = 0; i < count; i += 1) {
        const c = candles[i];
        if (c.low < low) low = c.low;
        if (c.high > high) high = c.high;
      }
    }

    return {
      low: Number.isFinite(low) ? low : 0,
      high: Number.isFinite(high) ? high : 0,
      open,
      current: latestCandle.close,
    };
  }, [candles]);

  // Works out the price change in percent for each period of the Performance card.
  // ── Performance Snapshot from candle history ──────────────────────
  const performanceData = useMemo(() => {
    const current = rangeData.current;

    // No price or no candles yet: show 0.00% for every period.
    if (!current || candles.length === 0) {
      return PERF_LABELS.map((label) => ({ label, change: 0, isDown: false }));
    }

    // Minutes per candle on the chosen timeframe (1 if unknown).
    const tfMinutes = TIMEFRAME_MINUTES[String(chartTimeframe).toUpperCase()] || 1;

    return PERF_LABELS.map((label) => {
      // How many candles back the period starts. If fewer candles are loaded, the oldest loaded
      // candle is used instead, so long periods may show the same value as shorter ones.
      const barsForPeriod = Math.max(1, Math.round(PERF_CANDLE_COUNTS[label] / tfMinutes));
      const lookback = Math.min(barsForPeriod, candles.length);
      const pastCandle = candles[Math.max(0, candles.length - lookback)];

      // The price at the start of the period: the open of the newest candle when the period is one
      // candle long, otherwise the close of the older candle.
      const pastPrice = (lookback === 1 ? pastCandle?.open : pastCandle?.close) || current;

      // Change in percent, rounded to 2 decimals, and whether it went down.
      const change = pastPrice !== 0 ? ((current - pastPrice) / pastPrice) * 100 : 0;

      return { label, change: Math.round(change * 100) / 100, isDown: change < 0 };
    });
  }, [candles, chartTimeframe, rangeData.current]);

  // Lazily mount below-fold DepthOfMarketPanel once its slot enters or nears the ScrollView viewport.
  const [depthPanelMounted, setDepthPanelMounted] = useState(false);
  const scrollViewportHeightRef = useRef(0);
  const scrollOffsetYRef = useRef(0);
  const depthSectionYRef = useRef<number | null>(null);

  const checkDepthPanelVisibility = useCallback(() => {
    if (depthSectionYRef.current === null || scrollViewportHeightRef.current <= 0) return;
    if (depthSectionYRef.current <= scrollOffsetYRef.current + scrollViewportHeightRef.current + DEPTH_PANEL_PRELOAD_MARGIN_PX) {
      setDepthPanelMounted(true);
    }
  }, []);

  const handleScrollViewportLayout = useCallback((event: { nativeEvent: { layout: { height: number } } }) => {
    scrollViewportHeightRef.current = event.nativeEvent.layout.height;
    checkDepthPanelVisibility();
  }, [checkDepthPanelVisibility]);

  const handleDepthSlotLayout = useCallback((event: { nativeEvent: { layout: { y: number } } }) => {
    depthSectionYRef.current = event.nativeEvent.layout.y;
    checkDepthPanelVisibility();
  }, [checkDepthPanelVisibility]);

  const handleAnalyticsScroll = useCallback((event: { nativeEvent: { contentOffset: { y: number } } }) => {
    scrollOffsetYRef.current = event.nativeEvent.contentOffset.y;
    if (!depthPanelMounted) {
      checkDepthPanelVisibility();
    }
  }, [checkDepthPanelVisibility, depthPanelMounted]);

  // Live broker news from GET /api/v1/news with 60s TTL cache across focus/symbol visits.
  const [newsItems, setNewsItems] = useState<BrokerNewsItem[]>([]);
  const [newsLoading, setNewsLoading] = useState(false);
  const [newsLoaded, setNewsLoaded] = useState(false);
  const [newsErrorKind, setNewsErrorKind] = useState<BrokerNewsErrorKind | null>(null);
  const [newsExpanded, setNewsExpanded] = useState(false);

  useEffect(() => {
    if (!isScreenFocused) return undefined;

    const applySortedNews = (sorted: BrokerNewsItem[]) => {
      const currencies = deriveNewsSymbolCurrencies(currentSymbol);
      const matching = currencies.length > 0
        ? sorted.filter((item) => currencies.includes(item.currency))
        : sorted;
      setNewsItems(matching.length > 0 ? matching : sorted);
      setNewsErrorKind(null);
      setNewsLoaded(true);
      setNewsLoading(false);
    };

    if (cachedBrokerNews && Date.now() - cachedBrokerNews.fetchedAt < BROKER_NEWS_CACHE_TTL_MS) {
      applySortedNews(cachedBrokerNews.sortedItems);
      return undefined;
    }

    const controller = new AbortController();
    setNewsLoading(true);
    void fetchBrokerNews({ limit: 50, signal: controller.signal })
      .then((items) => {
        if (controller.signal.aborted) return;
        const sorted = items.slice().sort((a, b) => b.publishedAt - a.publishedAt);
        cachedBrokerNews = { fetchedAt: Date.now(), sortedItems: sorted };
        applySortedNews(sorted);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setNewsItems([]);
        setNewsErrorKind(error instanceof BrokerNewsError ? error.kind : 'failed');
        setNewsLoaded(true);
        setNewsLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [currentSymbol, isScreenFocused]);

  // Opens or closes a card with a smooth size animation on iOS; skip global
  // LayoutAnimation on Android Fabric to avoid SurfaceMountingManager child-index
  // desyncs (`RTX5-MOBILE-Y` / `RTX5-MOBILE-2R`).
  const toggleSection = useCallback((setter: React.Dispatch<React.SetStateAction<boolean>>) => {
    if (Platform.OS === 'ios') {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }
    setter(prev => !prev);
  }, []);



  // The page. Its layout callback tells the code above that the page is drawn.
  return (
    <Screen
      collapsable={false}
      onLayout={handleLaunchBodyLayout}
      style={styles.screen}
    >
      {/* Hide the default navigation header; the page draws its own. */}
      <Stack.Screen options={{ headerShown: false }} />

      {/* Header bar below the status bar: back arrow, title "Analytics · symbol", and an empty box
          so the title stays centred. */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
        <View style={styles.headerRow}>
          {/* Back button: goes back, or to the chart tab if there is nothing to go back to. */}
          <Pressable
            onPress={() => safeRouterBack(router, '/(tabs)/chart')}
            activateOnPressIn
            hitSlop={16}
            style={styles.headerBackBtn}
          >
            {/* Back arrow icon. */}
            <Ionicons name="arrow-back" size={24} color={T.text} />
          </Pressable>

          {/* Centred title "Analytics · symbol". It ignores touches so it never blocks the back
              button. */}
          <View style={styles.headerTitleWrap} pointerEvents="none">
            <Text style={styles.headerTitle} numberOfLines={1}>
              {t('Analytics')} · {currentSymbol}
            </Text>
          </View>

          {/* Empty box as wide as the back button, to keep the title centred. */}
          <View style={styles.headerBackBtn} />
        </View>
      </View>

      {/* The scrolling body with all cards. */}
      <ScrollView
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        onLayout={handleScrollViewportLayout}
        onScroll={depthPanelMounted ? undefined : handleAnalyticsScroll}
        scrollEventThrottle={64}
      >

        {/* Performance card: one column per period with an arrow and the change in percent. Up is
            shown in the buy colour, down in the sell colour. */}

        {/* Performance Block — Dynamic from candle data */}
        <View style={styles.card}>
          <Text style={styles.cardHeader}>{t('Performance Snapshot')}</Text>
          <View style={styles.perfBlock}>
            {performanceData.map((item, i) => (
              <React.Fragment key={item.label}>
                {/* Thin line between columns. */}
                {i !== 0 && <View style={styles.perfDivider} />}

                {/* One column: period name, then an up or down arrow and the change without its
                    sign. */}
                <View style={styles.perfItem}>
                  <Text style={styles.perfLabel}>{t(item.label)}</Text>
                  <View style={styles.perfChangeRow}>
                    <Ionicons name={item.isDown ? 'arrow-down' : 'arrow-up'} size={10} color={item.isDown ? T.trading.sell.primary : T.trading.buy.primary} />
                    <Text style={item.isDown ? styles.perfValRed : styles.perfValBlue}>
                      {Math.abs(item.change).toFixed(2)}%
                    </Text>
                  </View>
                </View>
              </React.Fragment>
            ))}
          </View>
        </View>

        {/* Daily Range card — memoized leaf owning its live quote subscription */}
        <AnalyticsDailyRangeCard
          symbol={currentSymbol}
          active={isScreenFocused}
          low={rangeData.low}
          high={rangeData.high}
          open={rangeData.open}
          candleCurrent={rangeData.current}
          T={T}
          isDark={isDark}
          styles={styles}
        />

        {/* Level 2 Depth of Market (DOM) — lazily mounted once scrolled into or near the viewport */}
        <View onLayout={handleDepthSlotLayout}>
          {depthPanelMounted ? (
            <DepthOfMarketPanel
              symbol={currentSymbol}
              active={isScreenFocused}
              T={T}
              isDark={isDark}
            />
          ) : (
            <View style={styles.card}>
              <Text style={styles.cardHeader}>{t('Depth of Market')}</Text>
              <View style={styles.emptyFeedBox}>
                <Text style={styles.emptyFeedText}>{t('Loading order book…')}</Text>
              </View>
            </View>
          )}
        </View>

        {/* Trading Signals — clean empty state until broker signals feed is connected */}
        <View style={styles.card}>
          <Text style={styles.cardHeader}>{t('Trading Signals')}</Text>
          <View style={styles.emptyFeedBox}>
            <Text style={styles.emptyFeedText}>{t('Trading signals feed unavailable')}</Text>
          </View>
        </View>

        {/* Upcoming Events — clean empty state */}
        <View style={styles.card}>
          <Text style={styles.cardHeader}>{t('Upcoming Events')}</Text>
          <View style={styles.emptyFeedBox}>
            <Text style={styles.emptyFeedText}>{t('No upcoming economic events')}</Text>
          </View>
        </View>

        {/* Latest news card — live GET /api/v1/news */}
        <View style={[styles.card, { marginBottom: 40 }]}>
          <View style={styles.cardHeaderRow}>
            <Text style={[styles.cardHeader, { marginBottom: 0 }]}>{t('Latest News')}</Text>
            <Pressable
              onPress={() => router.push('/news')}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={t('View All')}
            >
              <Text style={styles.linkText}>{t('View All')}</Text>
            </Pressable>
          </View>
          {newsLoading && !newsLoaded ? (
            <View style={styles.emptyFeedBox}>
              <Text style={styles.emptyFeedText}>{t('Loading news…')}</Text>
            </View>
          ) : newsErrorKind && newsItems.length === 0 ? (
            <View style={styles.emptyFeedBox}>
              <Text style={styles.emptyFeedText}>
                {newsErrorKind === 'unavailable' ? t('News service unavailable') : t('Could not load news')}
              </Text>
            </View>
          ) : newsItems.length === 0 ? (
            <View style={styles.emptyFeedBox}>
              <Text style={styles.emptyFeedText}>{t('No market news available')}</Text>
            </View>
          ) : (
            <View style={styles.listContainer}>
              {(newsExpanded ? newsItems : newsItems.slice(0, NEWS_PREVIEW_COUNT)).map((item, i) => (
                <Pressable
                  key={item.id}
                  style={[styles.newsItem, i !== 0 && styles.divider]}
                  onPress={() => {
                    if (item.url) {
                      void Linking.openURL(item.url).catch(() => undefined);
                    }
                  }}
                >
                  <View style={styles.newsTexts}>
                    <Text style={styles.newsTitle} numberOfLines={2}>{item.title}</Text>
                    <View style={styles.newsMetaRow}>
                      {item.currency ? <Text style={styles.newsPair}>{item.currency}</Text> : null}
                      {item.source ? <Text style={styles.newsTime}>{item.source}</Text> : null}
                      <View style={styles.newsMetaSpacer} />
                      <Text style={styles.newsTime}>{formatNewsAge(item.publishedAt)}</Text>
                    </View>
                  </View>
                  <Ionicons name="open-outline" size={16} color={T.textMuted} style={{ marginLeft: 8 }} />
                </Pressable>
              ))}

              {newsItems.length > NEWS_PREVIEW_COUNT && (
                <Pressable style={styles.linkBtn} onPress={() => toggleSection(setNewsExpanded)}>
                  <View style={styles.linkRow}>
                    <Text style={styles.linkText}>{newsExpanded ? t('Show Less') : t('More Updates')}</Text>
                    <Ionicons name={newsExpanded ? 'chevron-up' : 'chevron-down'} size={16} color={T.trading.buy.hover} />
                  </View>
                </Pressable>
              )}
            </View>
          )}
        </View>

      </ScrollView>
    </Screen>
  );
}

// Builds all styles of the page for the current theme colours. Cards use the glass colour.
function makeStyles(T: ThemeColors, isDark: boolean) {
  const cardBg = T.glass2;

  return StyleSheet.create({
    // The whole page, and the top space of the scrolling body.
    screen: {
      flex: 1,
      backgroundColor: T.bg,
    },

    scrollContent: {
      paddingTop: spacing.md,
    },

    // Header bar with a thin bottom line, its row, the back button box and the centred title.
    header: {
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? T.borderSubtle : T.border,
      backgroundColor: T.bg,
    },

    // The row inside the header: back button, title, empty box.
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },

    headerBackBtn: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // The title area takes all free space and centres the title.
    headerTitleWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },

    headerTitle: {
      color: T.text,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    // The rounded card around each section, with a soft shadow (stronger in dark mode).
    card: {
      marginHorizontal: spacing.md,
      marginBottom: spacing.md,
      padding: spacing.md,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: cardBg,
      shadowColor: isDark ? '#000000' : '#64748B',
      shadowOffset: { width: 0, height: isDark ? 4 : 2 },
      shadowOpacity: isDark ? 0.08 : 0.06,
      shadowRadius: isDark ? 16 : 8,
      elevation: isDark ? 4 : 1,
    },

    // Row holding a card title and an icon.
    cardHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: spacing.md,
    },

    // Small grey upper-case card title.
    cardHeader: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.9,
      textTransform: 'uppercase',
      marginBottom: 14,
    },

    // Performance card: the row of periods, one column, the thin line between columns.
    perfBlock: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 2,
    },

    perfItem: {
      flex: 1,
      alignItems: 'center',
    },

    perfDivider: {
      width: 1,
      height: 26,
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : T.borderSubtle,
    },

    // Period name above the value.
    perfLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
      marginBottom: 6,
    },

    // Arrow and percent side by side; the percent in sell colour (down) or buy colour (up).
    // Numbers use same-width digits so they do not jump when they change.
    perfChangeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
    },

    perfValRed: {
      color: T.trading.sell.primary,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
    },

    perfValBlue: {
      color: T.trading.buy.primary,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
    },

    // Daily Range title row and the "Live" pill (profit colour) with its dot and text.
    // ── Daily Range — Modern Design ──────────────────────────────────────
    rangeHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 4,
    },

    // Rounded "Live" pill tinted with the profit colour.
    rangeLivePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: T.upGlow,
      borderWidth: 1,
      borderColor: `${T.trading.profit}33`,
    },

    // Small dot and the upper-case "Live" text, in the profit colour.
    rangeLiveDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: T.trading.profit,
    },

    rangeLiveText: {
      color: T.trading.profit,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
    },

    // Big price row: the price itself and the daily change pill.
    // Hero row
    rangeHeroRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 14,
    },

    // The big price: large bold digits of equal width; it takes the free space.
    rangeHeroPrice: {
      color: T.text,
      fontSize: FONT_SIZE.displaySm,
      fontWeight: FONT_WEIGHT.bold,
      fontVariant: ['tabular-nums'],
      letterSpacing: -0.3,
      flex: 1,
    },

    // The daily change pill and its text. Colours are set in the JSX by the change sign.
    rangeChangePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 8,
      borderWidth: 1,
    },

    rangeChangePillText: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
    },

    // "Position in range" row: label on the left, zone name and percent on the right.
    // Position-in-range row
    rangePositionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 16,
    },

    rangePositionLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
    },

    // Zone name and percent, lined up on the text baseline.
    rangePositionRight: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: 8,
    },

    rangePositionZone: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
    },

    rangePositionPct: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },

    // The range bar: the grey track, the coloured fill from the left, and the round marker.
    // Range bar
    rangeBarSection: {
      marginBottom: 16,
    },

    rangeBarOuter: {
      position: 'relative',
      paddingVertical: 12,
    },

    // The grey track of the bar.
    rangeBarTrack: {
      height: 6,
      borderRadius: 3,
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
      position: 'relative',
      justifyContent: 'center',
    },

    // The coloured part of the bar, from the left edge. Its width is set in the JSX.
    rangeBarFill: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      borderRadius: 3,
      zIndex: 2,
    },

    // Round marker centred on the price position (negative margins move its middle onto the spot).
    rangeBarThumb: {
      position: 'absolute',
      top: '50%',
      width: 14,
      height: 14,
      borderRadius: 7,
      borderWidth: 3,
      marginLeft: -7,
      marginTop: -7,
      zIndex: 3,
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.18,
      shadowRadius: 3,
      elevation: 2,
    },

    // Low and High labels with their prices, under the bar.
    rangeEndpointsRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: 6,
    },

    rangeEndpointCol: {
      alignItems: 'flex-start',
    },

    // Small "Low"/"High" label and the price under it.
    rangeEndpointLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
      marginBottom: 2,
    },

    rangeEndpointValue: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },

    // The four small numbers under a thin top line: each column, the dividers, labels and values.
    // Stats grid
    rangeStatsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      borderTopWidth: 1,
      borderTopColor: isDark ? 'rgba(255,255,255,0.06)' : T.borderSubtle,
      paddingTop: 14,
    },

    rangeStatItem: {
      flex: 1,
      alignItems: 'center',
    },

    rangeStatDivider: {
      width: 1,
      height: 28,
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : T.borderSubtle,
    },

    // Label above each small number, and the number itself.
    rangeStatLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
      marginBottom: 4,
    },

    rangeStatValue: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },

    // Rows of the High Margin list: row layout, texts, time with its leverage chip, and the event
    // text below.
    listContainer: {
      paddingBottom: 4,
    },

    listItem: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 13,
    },

    // Text block of a row; the time row holds the time and the leverage chip.
    listTexts: {
      flex: 1,
      paddingRight: 16,
    },

    listTimeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginBottom: 4,
    },

    listTime: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: ['tabular-nums'],
    },

    // Small grey chip with the leverage (for example 1:200).
    leverageChip: {
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 5,
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
    },

    leverageChipText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.3,
      fontVariant: ['tabular-nums'],
    },

    // Event names under the time.
    listDesc: {
      color: T.textSub,
      fontSize: FONT_SIZE.md,
      lineHeight: 18,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Thin line above every row except the first.
    divider: {
      borderTopWidth: 1,
      borderTopColor: isDark ? 'rgba(255,255,255,0.06)' : T.borderSubtle,
    },

    // The "View All" / "Show Less" link under a list: button, text and icon row.
    linkBtn: {
      marginTop: spacing.sm,
      alignItems: 'center',
      paddingVertical: 14,
    },

    linkText: {
      color: T.trading.buy.hover,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
    },

    linkRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },

    // Signal card: the entry / target / stop loss box, its columns, dividers, labels and values.
    signalMetricsGrid: {
      flexDirection: 'row',
      marginTop: 16,
      borderRadius: 12,
      backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.06)' : T.borderSubtle,
      paddingVertical: 12,
    },

    signalMetricCol: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },

    signalMetricDiv: {
      width: 1,
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : T.borderSubtle,
    },

    // Label and value of the entry / target / stop loss prices.
    signalMetricLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
      marginBottom: 4,
    },

    signalMetricVal: {
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
    },

    // The small risk/reward and confidence badges.
    signalSecondaryMetrics: {
      flexDirection: 'row',
      gap: 12,
      marginTop: 16,
    },

    signalSecBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },

    signalSecText: {
      color: T.textSub,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
    },

    // Signal card top part: the row with the round icon, the "Buy Opportunity" texts.
    signalsContainer: {
      paddingBottom: 4,
    },

    signalHeroRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 16,
      paddingBottom: 16,
      borderBottomWidth: 1,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : T.borderSubtle,
    },

    // Round circle with a light up-colour tint around the trend icon.
    signalOrb: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: T.upGlow,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 12,
    },

    signalHeroTexts: {
      flex: 1,
    },

    // "Buy Opportunity" in the buy colour, and the symbol line under it.
    signalPrimaryAction: {
      color: T.trading.buy.primary,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.3,
      textTransform: 'uppercase',
    },

    signalSubAction: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      marginTop: 2,
    },

    // The Active/Expired badge: grey by default, profit colour when active, with a glowing dot or
    // a grey dot.
    signalBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)',
    },

    signalBadgeActive: {
      backgroundColor: T.upGlow,
      borderColor: `${T.trading.profit}33`,
    },

    // Glowing dot in the profit colour for an active signal; plain grey dot for an expired one.
    signalActiveDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: T.trading.profit,
      shadowColor: T.trading.profit,
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0.8,
      shadowRadius: 4,
      elevation: 2,
    },

    signalInactiveDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: T.textMuted,
    },

    // Badge text; profit colour when the signal is active.
    signalBadgeText: {
      color: T.text,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },

    signalBadgeTextActive: {
      color: T.trading.profit,
    },

    // Signal title and description text.
    signalBody: {
      marginBottom: 4,
    },

    signalTitle: {
      color: T.text,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.medium,
      marginBottom: 6,
    },

    signalDesc: {
      color: T.textSub,
      fontSize: FONT_SIZE.base,
      lineHeight: 20,
    },

    // Events card: each row, the round flag picture, texts, title row, title, and the country/time
    // line.
    eventItem: {
      flexDirection: 'row',
      paddingVertical: 13,
    },

    // Round flag picture with a thin border.
    flagIcon: {
      width: 28,
      height: 28,
      borderRadius: 14,
      marginRight: 12,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.1)' : T.borderSubtle,
    },

    eventTexts: {
      flex: 1,
      justifyContent: 'center',
    },

    eventTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 5,
    },

    // Event title (takes the free space) and the country/time line.
    eventTitle: {
      color: T.text,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.medium,
      flex: 1,
      marginRight: 8,
    },

    eventMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },

    eventMeta: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
    },

    // The importance pill (LOW / MED / HIGH) with its dot and text.
    impactPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 6,
      paddingVertical: 3,
      borderRadius: 6,
    },

    impactDot: {
      width: 5,
      height: 5,
      borderRadius: 2.5,
    },

    impactPillText: {
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
    },

    // News card: each row, the picture, the headline, the bottom line with symbol, change and age,
    // and the spacer that pushes the age to the right.
    newsItem: {
      flexDirection: 'row',
      paddingVertical: 13,
      alignItems: 'center',
    },

    // Rounded square news picture with a grey background while it loads.
    newsImage: {
      width: 52,
      height: 52,
      borderRadius: 10,
      marginRight: 12,
      backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : T.glass1,
    },

    newsTexts: {
      flex: 1,
    },

    // Headline text, then the bottom line with the symbol, change and age.
    newsTitle: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      lineHeight: 19,
      marginBottom: 6,
    },

    newsMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },

    newsMetaSpacer: {
      flex: 1,
    },

    // Symbol name, the change (sell colour unless the JSX makes it the buy colour) and the age.
    newsPair: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },

    newsChange: {
      color: T.trading.sell.primary,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },

    newsTime: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
    },

    emptyFeedBox: {
      paddingVertical: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },

    emptyFeedText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.md,
      textAlign: 'center',
    },
  });
}
