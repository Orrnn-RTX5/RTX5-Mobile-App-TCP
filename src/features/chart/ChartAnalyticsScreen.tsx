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
// Where the data comes from: the live price comes from the quotes WebSocket (live price feed) and
// the candles (price bars with open, high, low and close) come from the live candle stream. The
// High Margin, signal, events and news cards use fixed sample data written in this file; they do
// not load anything from the server.
//
// Main pieces, in order:
// 1. Sample data lists and small helpers (time text, decimals, smooth curve path). Some of them
//    (the curve path and the signal detail list) are not used by the page now.
// 2. ChartAnalyticsScreen: reads the route, removes the instant-open cover when drawn, loads the
//    live price and candles, and works out the daily range and the performance values.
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
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, Stack, useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, Image, LayoutAnimation, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Screen } from '../../ui/components/Screen';
import { useTranslation } from '../../i18n/useTranslation';
import { useIsDarkTheme } from '../../state/themeMode';
import { useUserPreferences } from '../../state/userPreferences';
import { useTheme, ThemeColors } from '../../ui/theme/useTheme';
import { spacing , FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/index';
import Svg, { Path, Defs, LinearGradient, Stop, Circle } from 'react-native-svg';
import { useMarketData } from '../../query/websocket';
import { useLiveCandles } from '../../domain/candles/hooks/useLiveCandles';
import { safeRouterBack } from '../../utils/navigation';
import { formatBackendPrice } from '../../utils/backendPrice';
import { formatBackendDailyChange } from '../../utils/backendDailyChange';
import { scheduleChartActionLaunchCovered } from './chartActionLaunchController';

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

// Sample High Margin Requirement periods: time window, the lower leverage and the news events that
// cause it. Fixed text, not live data.
const HMR_PERIODS = [
  { time: '23:25 – 23 Mar, 03:35', leverage: '1:200', events: 'ECB Cipollone Speech · Fed Chair Remarks' },
  { time: '23 Mar, 17:00 – 18:01', leverage: '1:200', events: 'Chicago Fed National Activity Index' },
  { time: '23 Mar, 17:45 – 18:01', leverage: '1:200', events: 'Chicago Fed National Activity Index' },
  { time: '24 Mar, 09:00 – 10:01', leverage: '1:200', events: 'German Manufacturing PMI' },
  { time: '24 Mar, 14:30 – 15:01', leverage: '1:200', events: 'US Durable Goods Orders' },
  { time: '25 Mar, 12:00 – 13:01', leverage: '1:200', events: 'UK CPI YoY' },
];

// How many rows a closed card shows (here High Margin; the same idea is used for events and news).
const HMR_PREVIEW_COUNT = 3;

// Sample upcoming economic events: name, country flag picture, country code, importance (1 to 3)
// and when it happens. Fixed text, not live data.
const UPCOMING_EVENTS = [
  { title: 'PPI YoY', flag: 'https://flagcdn.com/w40/de.png', countryCode: 'DE', impact: 3, time: 'In 1 hour' },
  { title: 'PPI MoM', flag: 'https://flagcdn.com/w40/de.png', countryCode: 'DE', impact: 3, time: 'In 1 hour' },
  { title: 'Balance of Trade', flag: 'https://flagcdn.com/w40/it.png', countryCode: 'IT', impact: 3, time: 'In 3 hours' },
  { title: 'Consumer Confidence', flag: 'https://flagcdn.com/w40/us.png', countryCode: 'US', impact: 2, time: 'In 5 hours' },
  { title: 'Retail Sales MoM', flag: 'https://flagcdn.com/w40/gb.png', countryCode: 'GB', impact: 2, time: 'Tomorrow' },
  { title: 'GDP QoQ', flag: 'https://flagcdn.com/w40/jp.png', countryCode: 'JP', impact: 3, time: 'In 12 hours' },
];

const EVENTS_PREVIEW_COUNT = 3;

// Sample news items: headline, the symbol it is about, its price change, age and a picture. Fixed
// text, not live data.
const LATEST_NEWS = [
  {
    title: 'EU urges halt to strikes on energy and water infrastructure amid Middle East su...',
    pair: 'EUR/USD', change: -0.20, time: '6 hours ago',
    image: 'https://images.unsplash.com/photo-1628151015968-3a4429e9ef04?w=100'
  },
  {
    title: 'EUR/USD surges over 1% as ECB rate hike talk hits USD',
    pair: 'EUR/USD', change: -0.20, time: '8 hours ago',
    image: 'https://images.unsplash.com/photo-1611974789855-9c2a0a7236a3?w=100'
  },
  {
    title: 'Forex Today: US Dollar Index drops below 100 after central banks hold rates',
    pair: 'EUR/USD', change: -0.20, time: '11 hours ago',
    image: 'https://images.unsplash.com/photo-1526304640581-d334cdbbf45e?w=100'
  },
  {
    title: 'Gold prices climb as weaker USD pushes haven demand',
    pair: 'XAU/USD', change: 0.45, time: '14 hours ago',
    image: 'https://images.unsplash.com/photo-1610375461246-83df859d849d?w=100'
  },
  {
    title: 'GBP/USD steadies near 1.32 as UK data boosts recovery outlook',
    pair: 'GBP/USD', change: 0.12, time: '16 hours ago',
    image: 'https://images.unsplash.com/photo-1579532537598-459ecdaf39cc?w=100'
  },
];

const NEWS_PREVIEW_COUNT = 3;

// Sample trading signal values: entry zone, targets, stop loss, risk/reward and confidence. Not
// used by the page at the moment: the signal card below writes its sample values directly.
const SIGNAL_DETAILS = [
  { label: 'Entry Zone', value: '1.1540 – 1.1560' },
  { label: 'Target 1', value: '1.1620' },
  { label: 'Target 2', value: '1.1680' },
  { label: 'Stop Loss', value: '1.1490' },
  { label: 'Risk/Reward', value: '1 : 2.4' },
  { label: 'Confidence', value: 'Medium-High' },
];

// Turns a time in seconds into "HH:MM" text in the phone's time zone.
// Helper: format unix timestamp to HH:MM
function formatTime(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
}

// Guess for price decimals when the feed sent none: 3 for yen pairs, 5 for others.
// Helper: get decimal precision for symbol
function getDecimals(sym: string): number {
  return sym.toUpperCase().includes('JPY') ? 3 : 5;
}

// Builds an SVG path that goes through all points with soft curves instead of sharp corners. Each
// step uses a curve whose two control points sit half way between the two points. Not used by the
// page at the moment.
// Converts a raw array of x,y coordinates into a mathematically smoothed SVG path
function generateSmoothPath(points: { x: number, y: number }[]) {
  // No points: no line.
  if (points.length === 0) return '';

  // Start at the first point, then add one curve to each next point.
  let d = `M ${points[0].x},${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    d += ` C ${p1.x + (p2.x - p1.x) / 2},${p1.y} ${p1.x + (p2.x - p1.x) / 2},${p2.y} ${p2.x},${p2.y}`;
  }

  return d;
}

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

  // Live quote for the symbol (only while the page is on screen). The shown price is the bid (the
  // sell price); it is 0 until the first quote arrives.
  // ── Live WebSocket Price ──────────────────────────────────────────
  const liveQuotes = useMarketData([currentSymbol], isScreenFocused);
  const liveQuote = liveQuotes[currentSymbol];
  const livePrice = liveQuote?.bid ?? 0;

  // Number of decimals: from the server when known, else the guess above.
  const decimals = liveQuote?.digits ?? getDecimals(currentSymbol);

  // Live candles of the symbol on the chart's timeframe (only while the page is on screen).
  // ── Live Candles (OHLC) from WebSocket ────────────────────────────
  const { candles } = useLiveCandles(currentSymbol, chartTimeframe, isScreenFocused);

  // Works out the Daily Range: low, high, open and current price of the latest day, plus the last
  // 20 closes as curve points (the page does not draw this curve at the moment).
  // ── Daily Range data from candles ─────────────────────────────────
  const rangeData = useMemo(() => {
    // No candles yet: all zero and no curve points.
    if (candles.length === 0) return { low: 0, high: 0, open: 0, current: 0, points: [] as { time: string; price: number }[] };

    // Find the date (in UTC) of the newest candle and keep only candles of that same date.
    const latestCandle = candles[candles.length - 1];
    const latestDayKey = new Date(latestCandle.time * 1000).toISOString().slice(0, 10);
    const dayCandles = candles.filter(
      (c) => new Date(c.time * 1000).toISOString().slice(0, 10) === latestDayKey,
    );

    // If none match (should not happen), use all candles.
    const activeRangeCandles = dayCandles.length > 0 ? dayCandles : candles;

    // Lowest low, highest high, first open of the day, and the newest close as the current price.
    const low = Math.min(...activeRangeCandles.map(c => c.low));
    const high = Math.max(...activeRangeCandles.map(c => c.high));
    const open = activeRangeCandles[0].open;
    const current = latestCandle.close;

    // The last 20 candles become curve points (time text and close price). Not drawn at the
    // moment.
    // Sample last 20 candles for sparkline
    const sample = candles.slice(-20);
    const points = sample.map(c => ({ time: formatTime(c.time), price: c.close }));

    return { low, high, open, current, points };
  }, [candles]);

  // Works out the price change in percent for each period of the Performance card.
  // ── Performance Snapshot from candle history ──────────────────────
  const performanceData = useMemo(() => {
    // Current price: newest candle close, or the live price.
    const current = rangeData.current || livePrice;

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
  }, [candles, chartTimeframe, rangeData.current, livePrice]);

  // useState = a value the screen remembers; changing it redraws the screen. Whether each card is
  // opened to show all its rows. All start closed. The signal card has no open/close button, so
  // its flag is not used.
  // Expand/collapse state for each section
  const [hmrExpanded, setHmrExpanded] = useState(false);
  const [signalExpanded, setSignalExpanded] = useState(false);
  const [eventsExpanded, setEventsExpanded] = useState(false);

  // The sample signal is always shown as active (coloured dot).
  const isSignalActive = true; // Set to false to test the EXPIRED gray dot indicator
  const [newsExpanded, setNewsExpanded] = useState(false);

  // Opens or closes a card with a smooth size animation.
  const toggleSection = (setter: React.Dispatch<React.SetStateAction<boolean>>) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setter(prev => !prev);
  };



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
        canCancelContentTouches={Platform.OS === 'ios'} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>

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

        {/* Daily Range card. The values are worked out first, then the card is drawn. */}
        {/* Daily Range — Enterprise Premium Design */}
        {(() => {
          // Current price (live bid, or the newest close), today's range size, and where the price
          // sits inside the range from 0% (at the low) to 100% (at the high). With no range, it is
          // 50%.
          const current = livePrice || rangeData.current;
          const range = rangeData.high - rangeData.low;
          const positionPct = range > 0 ? Math.max(0, Math.min(100, ((current - rangeData.low) / range) * 100)) : 50;

          // Daily change in percent from the feed. Its sign sets the accent colour; grey when
          // missing.
          const changePct = liveQuote?.changePct;
          const hasDailyChange = typeof changePct === 'number' && Number.isFinite(changePct);
          const isUp = typeof changePct === 'number' && changePct >= 0;
          const accentColor = hasDailyChange ? (isUp ? T.trading.profit : T.trading.sell.primary) : T.textMuted;

          // Range size as a percent of the price (how much the price moves in a day).
          const volatilityPct = current > 0 ? (range / current) * 100 : 0;

          // The price as display text.
          const priceStr = formatBackendPrice(current);

          // Name and colour of the zone: top third "Upper", middle "Mid", bottom third "Lower".
          // Where to render the position indicator zone label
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

              {/* Big price and a pill with the daily change: profit colour with an up arrow, red
                  with a down arrow, or grey with a dash when there is no daily change. */}

              {/* Hero: split-decimal price + signed change pill */}
              <View style={styles.rangeHeroRow}>
                <Text style={styles.rangeHeroPrice} numberOfLines={1} adjustsFontSizeToFit>
                  {priceStr}
                </Text>
                <View style={[styles.rangeChangePill, { backgroundColor: hasDailyChange ? (isUp ? T.upGlow : 'rgba(239,68,68,0.12)') : 'transparent', borderColor: hasDailyChange ? (isUp ? `${T.trading.profit}60` : 'rgba(239,68,68,0.25)') : T.border }]}>
                  <Ionicons name={hasDailyChange ? (isUp ? 'caret-up' : 'caret-down') : 'remove'} size={11} color={accentColor} />
                  <Text style={[styles.rangeChangePillText, { color: accentColor }]}>
                    {formatBackendDailyChange(changePct)}
                  </Text>
                </View>
              </View>

              {/* "Position in range" row with the zone name and the percent. */}
              {/* Position-in-range row */}
              <View style={styles.rangePositionRow}>
                <Text style={styles.rangePositionLabel}>{t('Position in range')}</Text>
                <View style={styles.rangePositionRight}>
                  <Text style={[styles.rangePositionZone, { color: zoneColor }]}>{zoneLabel}</Text>
                  <Text style={styles.rangePositionPct}>{positionPct.toFixed(0)}%</Text>
                </View>
              </View>

              {/* The range bar: filled from the left up to the price position, with a round marker
                  at the price. Fill and marker use the accent colour (profit colour, red or grey). */}

              {/* Range bar */}
              <View style={styles.rangeBarSection}>
                <View style={styles.rangeBarOuter}>
                  <View style={styles.rangeBarTrack}>
                    <View style={[styles.rangeBarFill, { width: `${positionPct}%`, backgroundColor: accentColor }]} />

                    {/* Round marker placed at the price position, with a ring in the card colour
                        around it. */}
                    <View style={[
                      styles.rangeBarThumb, 
                      { 
                        left: `${positionPct}%`, 
                        backgroundColor: accentColor, 
                        shadowColor: accentColor, 
                        borderColor: isDark ? T.glass2 : '#FFFFFF'
                      }
                    ]} />
                  </View>
                </View>

                {/* Today's low on the left and today's high on the right. */}
                {/* Low / High labels */}
                <View style={styles.rangeEndpointsRow}>
                  <View style={styles.rangeEndpointCol}>
                    <Text style={styles.rangeEndpointLabel}>{t('Low')}</Text>
                    <Text style={styles.rangeEndpointValue}>{formatBackendPrice(rangeData.low)}</Text>
                  </View>
                  <View style={[styles.rangeEndpointCol, { alignItems: 'flex-end' }]}>
                    <Text style={styles.rangeEndpointLabel}>{t('High')}</Text>
                    <Text style={styles.rangeEndpointValue}>{formatBackendPrice(rangeData.high)}</Text>
                  </View>
                </View>
              </View>

              {/* Four small numbers in a row, split by thin lines: open price, range size (with the
                  symbol's decimals), volatility in percent, and the daily change in the accent
                  colour. */}

              {/* Premium stats grid: Open / Range / Volatility / Change */}
              <View style={styles.rangeStatsRow}>
                <View style={styles.rangeStatItem}>
                  <Text style={styles.rangeStatLabel}>{t('Open')}</Text>
                  <Text style={styles.rangeStatValue}>{formatBackendPrice(rangeData.open)}</Text>
                </View>

                {/* Thin line between two numbers. */}
                <View style={styles.rangeStatDivider} />
                <View style={styles.rangeStatItem}>
                  <Text style={styles.rangeStatLabel}>{t('Range')}</Text>
                  <Text style={styles.rangeStatValue}>{range.toFixed(decimals)}</Text>
                </View>
                <View style={styles.rangeStatDivider} />

                {/* Volatility: the day's range as a percent of the price. */}
                <View style={styles.rangeStatItem}>
                  <Text style={styles.rangeStatLabel}>{t('Volatility')}</Text>
                  <Text style={styles.rangeStatValue}>{volatilityPct.toFixed(2)}%</Text>
                </View>
                <View style={styles.rangeStatDivider} />

                {/* Daily change from the feed, coloured like the change pill. */}
                <View style={styles.rangeStatItem}>
                  <Text style={styles.rangeStatLabel}>{t('Change')}</Text>
                  <Text style={[styles.rangeStatValue, { color: accentColor }]}>{formatBackendDailyChange(changePct)}</Text>
                </View>
              </View>
            </View>
          );
        })()}

        {/* High Margin Requirements (HMR) card: periods when the broker lowers the leverage. */}
        {/* HMR List */}
        <View style={styles.card}>
          {/* Card title with an info icon. */}
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardHeader}>{t('Upcoming HMR Periods')}</Text>
            <Ionicons name="information-circle-outline" size={20} color={T.textMuted} />
          </View>
          <View style={styles.listContainer}>
            {/* All periods when the card is open, else only the first three. */}
            {(hmrExpanded ? HMR_PERIODS : HMR_PERIODS.slice(0, HMR_PREVIEW_COUNT)).map((item, i) => (
              <React.Fragment key={i}>
                {/* One period: time window with a leverage chip, the events below it, and a bell
                    icon. A thin line separates rows (not above the first row). */}
                <View style={[styles.listItem, i !== 0 && styles.divider]}>
                  <View style={styles.listTexts}>
                    <View style={styles.listTimeRow}>
                      <Text style={styles.listTime}>{item.time}</Text>
                      <View style={styles.leverageChip}>
                        <Text style={styles.leverageChipText}>{item.leverage}</Text>
                      </View>
                    </View>

                    {/* The news events behind this period, cut to one line. */}
                    <Text style={styles.listDesc} numberOfLines={1}>{item.events}</Text>
                  </View>
                  <Ionicons name="notifications-outline" size={18} color={T.textMuted} />
                </View>
              </React.Fragment>
            ))}

            {/* "View All Periods" / "Show Less" link, shown only when there are more rows than the
                preview. */}
            {HMR_PERIODS.length > HMR_PREVIEW_COUNT && (
              // Tap to open or close the list, with an arrow pointing up or down.
              <Pressable style={styles.linkBtn} onPress={() => toggleSection(setHmrExpanded)}>
                <View style={styles.linkRow}>
                  <Text style={styles.linkText}>{hmrExpanded ? t('Show Less') : t('View All Periods')}</Text>
                  <Ionicons name={hmrExpanded ? 'chevron-up' : 'chevron-down'} size={16} color={T.trading.buy.hover} />
                </View>
              </Pressable>
            )}
          </View>
        </View>

        {/* Trading signal card (sample content, not live data). */}
        {/* Signals */}
        <View style={styles.card}>
          <Text style={styles.cardHeader}>{t('Trading Signals')}</Text>
          <View style={styles.signalsContainer}>
            {/* Top row: a round icon, "Buy Opportunity" with the symbol, and an Active/Expired
                badge. */}
            <View style={styles.signalHeroRow}>
              <View style={styles.signalOrb}>
                <Ionicons name="trending-up" size={24} color={T.trading.buy.primary} />
              </View>
              <View style={styles.signalHeroTexts}>
                <Text style={styles.signalPrimaryAction}>{t('Buy Opportunity')}</Text>
                <Text style={styles.signalSubAction}>{currentSymbol} • {t('Intraday')}</Text>
              </View>

              {/* Badge: dot in the profit colour and "Active" for an active signal, grey dot and
                  "Expired" otherwise. */}
              <View style={[styles.signalBadge, isSignalActive && styles.signalBadgeActive]}>
                <View style={isSignalActive ? styles.signalActiveDot : styles.signalInactiveDot} />
                <Text style={[styles.signalBadgeText, isSignalActive ? styles.signalBadgeTextActive : { color: T.textMuted }]}>
                  {isSignalActive ? t('Active') : t('Expired')}
                </Text>
              </View>
            </View>
            
            {/* Signal title and short description (fixed English text, not translated). */}
            <View style={styles.signalBody}>
              <Text style={styles.signalTitle}>Consolidation Breakout Expected</Text>
              <Text style={styles.signalDesc}>Medium term bias remains strongly bullish with upper targets in sight. Resistance break triggers continuation.</Text>
            </View>

            {/* Entry, target (buy colour) and stop loss (sell colour) prices, split by thin lines.
                A stop loss is the price where a losing trade is closed to limit the loss. */}
            <View style={styles.signalMetricsGrid}>
              <View style={styles.signalMetricCol}>
                <Text style={styles.signalMetricLabel}>{t('Entry')}</Text>
                <Text style={[styles.signalMetricVal, { color: T.text }]}>1.1550</Text>
              </View>
              <View style={styles.signalMetricDiv} />

              {/* Target price in the buy colour. */}
              <View style={styles.signalMetricCol}>
                <Text style={styles.signalMetricLabel}>{t('Target')}</Text>
                <Text style={[styles.signalMetricVal, { color: T.trading.buy.primary }]}>1.1680</Text>
              </View>
              <View style={styles.signalMetricDiv} />

              {/* Stop loss price in the sell colour. */}
              <View style={styles.signalMetricCol}>
                <Text style={styles.signalMetricLabel}>{t('Stop Loss')}</Text>
                <Text style={[styles.signalMetricVal, { color: T.trading.sell.primary }]}>1.1490</Text>
              </View>
            </View>

            {/* Two small badges: risk/reward ratio and how confident the signal is. */}
            <View style={styles.signalSecondaryMetrics}>
              <View style={styles.signalSecBadge}>
                <Ionicons name="pie-chart" size={12} color={T.textMuted} />
                <Text style={styles.signalSecText}>{t('Risk/Reward')} 1:2.4</Text>
              </View>

              {/* Confidence badge with a shield icon. */}
              <View style={styles.signalSecBadge}>
                <Ionicons name="shield-checkmark" size={12} color={T.textMuted} />
                <Text style={styles.signalSecText}>{t('Med-High Conviction')}</Text>
              </View>
            </View>
          </View>
        </View>

        {/* Upcoming economic events card. */}
        {/* Events */}
        <View style={styles.card}>
          <Text style={styles.cardHeader}>{t('Upcoming Events')}</Text>
          <View style={styles.listContainer}>
            {/* All events when the card is open, else only the first three. */}
            {(eventsExpanded ? UPCOMING_EVENTS : UPCOMING_EVENTS.slice(0, EVENTS_PREVIEW_COUNT)).map((item, i) => (
              <React.Fragment key={i}>
                {/* One event: country flag, title with an importance pill, and country code with
                    the time. */}
                <View style={[styles.eventItem, i !== 0 && styles.divider]}>
                  {/* Flag picture loaded from the internet. */}
                  <Image source={{ uri: item.flag }} style={styles.flagIcon} />
                  <View style={styles.eventTexts}>
                    <View style={styles.eventTitleRow}>
                      <Text style={styles.eventTitle}>{item.title}</Text>

                      {/* Importance pill: grey "LOW" by default, red "HIGH" for importance 3 or
                          more, orange "MED" for importance 2. */}
                      {(() => {
                        let cfg = { bg: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', color: T.textMuted, text: 'LOW' };
                        if (item.impact >= 3) cfg = { bg: isDark ? 'rgba(239, 68, 68, 0.15)' : 'rgba(239, 68, 68, 0.1)', color: T.trading.sell.primary, text: 'HIGH' };
                        else if (item.impact === 2) cfg = { bg: isDark ? 'rgba(245, 158, 11, 0.12)' : 'rgba(245, 158, 11, 0.1)', color: '#F59E0B', text: 'MED' };

                        // The pill: a small coloured dot and the translated level word.
                        return (
                          <View style={[styles.impactPill, { backgroundColor: cfg.bg }]}>
                            <View style={[styles.impactDot, { backgroundColor: cfg.color }]} />
                            <Text style={[styles.impactPillText, { color: cfg.color }]}>{t(cfg.text)}</Text>
                          </View>
                        );
                      })()}
                    </View>

                    {/* Country code and when the event happens. */}
                    <View style={styles.eventMetaRow}>
                      <Text style={styles.eventMeta}>{item.countryCode}  ·  {item.time}</Text>
                    </View>
                  </View>
                </View>
              </React.Fragment>
            ))}

            {/* "Economic Calendar" / "Show Less" link to open or close the card. */}
            {UPCOMING_EVENTS.length > EVENTS_PREVIEW_COUNT && (
              <Pressable style={styles.linkBtn} onPress={() => toggleSection(setEventsExpanded)}>
                <View style={styles.linkRow}>
                  <Text style={styles.linkText}>{eventsExpanded ? t('Show Less') : t('Economic Calendar')}</Text>
                  <Ionicons name={eventsExpanded ? 'chevron-up' : 'chevron-down'} size={16} color={T.trading.buy.hover} />
                </View>
              </Pressable>
            )}
          </View>
        </View>

        {/* Latest news card, with extra space below it as the last card. */}
        {/* News */}
        <View style={[styles.card, { marginBottom: 40 }]}>
          <Text style={styles.cardHeader}>{t('Latest News')}</Text>
          <View style={styles.listContainer}>
            {/* All news when the card is open, else only the first three. */}
            {(newsExpanded ? LATEST_NEWS : LATEST_NEWS.slice(0, NEWS_PREVIEW_COUNT)).map((item, i) => (
              <React.Fragment key={i}>
                {/* One news item: a picture, the headline (two lines at most), and below it the
                    symbol, its change with an up or down arrow, and the age of the news. */}
                <View style={[styles.newsItem, i !== 0 && styles.divider]}>
                  {/* News picture loaded from the internet. */}
                  <Image source={{ uri: item.image }} style={styles.newsImage} />
                  <View style={styles.newsTexts}>
                    <Text style={styles.newsTitle} numberOfLines={2}>{item.title}</Text>
                    <View style={styles.newsMetaRow}>
                      <Text style={styles.newsPair}>{item.pair}</Text>
                      <Ionicons name={item.change >= 0 ? 'arrow-up' : 'arrow-down'} size={10} color={item.change >= 0 ? T.trading.buy.primary : T.trading.sell.primary} />

                      {/* Change in percent without its sign (the arrow shows the direction); buy
                          colour when up. */}
                      <Text style={[styles.newsChange, item.change >= 0 && { color: T.trading.buy.primary }]}>{Math.abs(item.change).toFixed(2)}%</Text>

                      {/* Empty space that pushes the age to the right edge. */}
                      <View style={styles.newsMetaSpacer} />
                      <Text style={styles.newsTime}>{item.time}</Text>
                    </View>
                  </View>
                </View>
              </React.Fragment>
            ))}

            {/* "More Updates" / "Show Less" link to open or close the card. */}
            {LATEST_NEWS.length > NEWS_PREVIEW_COUNT && (
              // Tap to open or close the list, with an arrow pointing up or down.
              <Pressable style={styles.linkBtn} onPress={() => toggleSection(setNewsExpanded)}>
                <View style={styles.linkRow}>
                  <Text style={styles.linkText}>{newsExpanded ? t('Show Less') : t('More Updates')}</Text>
                  <Ionicons name={newsExpanded ? 'chevron-up' : 'chevron-down'} size={16} color={T.trading.buy.hover} />
                </View>
              </Pressable>
            )}
          </View>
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
  });
}
