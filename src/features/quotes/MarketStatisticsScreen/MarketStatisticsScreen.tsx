// =============================================================================
// FILE: MarketStatisticsScreen.tsx
//
// What this file does:
// The "Market Statistics" screen. It opens when the user taps a symbol on the Quotes screen and
// picks Market Statistics in the options sheet. Route: /quotes/market-statistics?symbol=XXX. It
// only shows information; there are no trade buttons.
//
// What the user sees, top to bottom:
// - A top bar with a back arrow and the title.
// - A main card: the symbol, its full name and category, a status chip (Live / Snapshot / Closed /
//   Unavailable), the live BID and ASK prices with up/down arrows and their day low/high, and a
//   strip with net change, points and range position.
// - "Session Statistics": bid high/low, ask high/low, open, close, mid price and day range.
// - "Market Overview": spread, change, points, volume, digits and the time of the last tick, in a
//   2-column grid.
// - "Day Range": low, current and high price with a bar.
// - "Market Sentiment": a buyers/sellers bar based on where the price sits in the day's range.
//
// Trading words: bid = sell price, ask = buy price, spread = the gap between them, points =
// smallest price steps, digits = number of decimals in the price, tick = one price update, volume
// = how much was traded.
//
// How it opens fast: like the Quote Details screen, a light copy (the launch shell) is shown
// first, and this screen tells the launch controller when its real body has painted (see
// quoteInfoLaunchController.ts). Back shows the shell again for a moment so the Quotes screen
// never looks half-drawn.
//
// Main pieces: small helper functions, MarketStatisticsScreen (the route component that handles
// the shell, focus and Back), and MarketStatisticsInteractiveContent (the real screen).
// =============================================================================

// A fast button, used in this file under the name Pressable.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';

// Imports: icons, navigation, React and React Native parts, and the safe-area insets (space for
// the status bar and the bottom edge).
/**
 * Market Statistics Screen
 *
 * Displays real-time market statistics for a single instrument.
 * Shows Bid, Bid high, Bid low, Ask, Ask high, Ask low, Open price,
 * and Close price with live tick data from WebSocket.
 *
 * Presents the MT5-style statistics as an enterprise trading-desk panel.
 */
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { ScrollView, Text, View, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Data and helpers: the quote type, live market data, theme, formatters, navigation, instrument
// details, daily candles, the buyers/sellers calculation, translation, local instrument names, the
// styles, and the launch shell and controller.
import type { QuoteItem } from '../../../domain/tradingModels';
import { useMarketData } from '../../../query/websocket';
import { useLiveQuoteSnapshot } from '../useLiveQuotes';
import { useIosScrollPauseHandlers } from '../../../utils/iosScrollPauseState';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useTheme } from '../../../ui/theme/useTheme';
import { fmt } from '../../../utils/format';
import { formatBackendPrice } from '../../../utils/backendPrice';
import { formatBackendDailyChange } from '../../../utils/backendDailyChange';
import {
  safeRouterBack,
  scheduleBackNavigationAfterVisualFrame,
} from '../../../utils/navigation';
import { normalizeSymbol } from '../../../domain/symbols';
import { useInstrumentMeta } from '../../../query/instruments';
import { useLatestDailyCandle } from '../../../domain/candles/query/candles';
import { calculateMarketSentiment } from '../../../domain/marketSentiment';
import { useTranslation } from '../../../i18n/useTranslation';
import { getMeta } from '../SymbolDetailsScreen/instrumentMeta';
import { makeMarketStatisticsStyles } from './styles';
import { QuoteInfoLaunchShell } from '../QuoteInfoLaunchShell';
import {
  beginQuoteInfoBackCover,
  completeQuoteInfoLaunch,
  markQuoteInfoLaunchCovered,
  quoteInfoLaunchController,
  scheduleQuoteInfoBackCoverRemoval,
} from '../quoteInfoLaunchController';
import { useDeferredRouteContentReady } from '../../../ui/components/DeferredRouteMount';

// Which way a value points; used for the small colored marker in each statistics row.
type StatDirection = 'up' | 'down' | 'neutral';

// One row of the Session Statistics table.
type StatRow = {
  label: string;
  value: string;
  direction: StatDirection;
};

// One cell of the Market Overview grid: label, value, optional color and an icon.
type MetricTile = {
  label: string;
  value: string;
  accent?: string;
  icon: keyof typeof Ionicons.glyphMap;
};

// Keeps a percent between 0 and 100.
const clampPercent = (value: number) => Math.min(100, Math.max(0, value));

// The value when it is a real number, otherwise the fallback.
const finiteOr = (value: number | undefined | null, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

// Short volume text: millions as "1.25M", thousands as "3.4K", smaller numbers as they are, "--"
// when unknown.
const formatVolume = (volume?: number) => {
  if (typeof volume !== 'number' || !Number.isFinite(volume)) return '--';
  const safeVolume = volume;
  if (safeVolume >= 1_000_000) return `${(safeVolume / 1_000_000).toFixed(2)}M`;
  if (safeVolume >= 1_000) return `${(safeVolume / 1_000).toFixed(1)}K`;

  return safeVolume.toLocaleString();
};

// Price text for a positive price, otherwise "--".
const formatMarketPrice = (value: number | undefined) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? formatBackendPrice(value)
    : '--';

// A time as "HH:MM:SS" (24-hour) in the phone's time zone, or "--".
const formatTickTime = (timestamp?: number) => {
  if (!timestamp || !Number.isFinite(timestamp)) return '--';
  return new Date(timestamp).toLocaleTimeString('en-GB', { hour12: false });
};

// The newest of all the time fields the quote carries (received, tick, server tick, last price
// change), or undefined.
const pickLatestTimestamp = (quote: QuoteItem) => {
  const candidates = [
    quote.lastReceivedAt,
    quote.lastTickAt,
    quote.feedTickAt,
    quote.lastPriceChangedAt,
  ].filter((value): value is number => typeof value === 'number' && Number.isFinite(value));

  return candidates.length > 0 ? Math.max(...candidates) : undefined;
};

// Compares a price with its previous value: up, down, or neutral (same, or no previous value).
const resolveDirection = (current: number, previous?: number): StatDirection => {
  if (typeof previous !== 'number' || !Number.isFinite(previous)) return 'neutral';
  if (current > previous) return 'up';
  if (current < previous) return 'down';

  return 'neutral';
};

/**
 * The route component for /quotes/market-statistics. Until the real body may be shown it draws the
 * light launch shell; after that it draws the real screen. It also tells the launch controller
 * when the real screen is painted, when it is left, and when Back is tapped.
 */
export function MarketStatisticsScreen() {
  // True while this screen is the one in front.
  const isScreenFocused = useIsFocused();

  // The launch controller's state. useSyncExternalStore = reads a value kept outside React and
  // redraws when it changes.
  const launchSnapshot = useSyncExternalStore(
    quoteInfoLaunchController.subscribe,
    quoteInfoLaunchController.getSnapshot,
    quoteInfoLaunchController.getSnapshot,
  );

  // True while the root launch shell for Market Statistics is covering the screen.
  // Optimistic cover already hides mount cost — mount the body on the same
  // focus frame so markCovered can swap as soon as the interactive tree paints.
  // Keep readiness sticky after markCovered removes the cover, so the body is
  // not torn down while the deferred 2-frame timer is still catching up.
  const launchCovers = launchSnapshot.visible
    && launchSnapshot.destination === 'market-statistics';

  // Becomes true once the screen has been focused.
  const deferredReady = useDeferredRouteContentReady(0, isScreenFocused);

  // Whether the real body is drawn. It is dropped when the screen loses focus, and turned on again
  // when focused and ready (or covered by the shell). useRef = a box that keeps a value between
  // redraws without causing a redraw.
  const bodyMountedRef = useRef(false);
  if (!isScreenFocused) {
    bodyMountedRef.current = false;
  } else if (deferredReady || launchCovers) {
    bodyMountedRef.current = true;
  }

  // Draw the real body only while focused.
  const contentReady = isScreenFocused && bodyMountedRef.current;

  // The symbol from the route address (EURUSD if missing), cleaned. useMemo = remembers a value
  // until its inputs change.
  const { symbol: routeSymbol = 'EURUSD' } = useLocalSearchParams<{ symbol?: string }>();
  const symbol = useMemo(() => normalizeSymbol(routeSymbol), [routeSymbol]);
  const router = useRouter();

  // Remembers whether the screen was focused before, and whether a Back tap is already running.
  const wasFocusedRef = useRef(false);
  const backNavigationStartedRef = useRef(false);

  // Talks to the launch controller when focus or readiness changes. useEffect = runs after the
  // screen is drawn and again when the listed values change.
  useEffect(() => {
    // The screen is in front: remember that and allow Back again.
    if (isScreenFocused) {
      wasFocusedRef.current = true;
      backNavigationStartedRef.current = false;

      // The real body is drawn: the shell cover can be removed.
      // Native-stack focus can precede its first visible frame. Retain the
      // exact optimistic layer until the real body is ready to cover it.
      if (contentReady) {
        markQuoteInfoLaunchCovered('market-statistics');
      }

      return;
    }

    // The screen just lost focus without our Back button: end the launch.
    if (wasFocusedRef.current) {
      wasFocusedRef.current = false;
      if (!backNavigationStartedRef.current) {
        completeQuoteInfoLaunch('market-statistics');
      }
    }
  }, [contentReady, isScreenFocused]);

  // Back button: show the shell again above everything, go back after one painted frame, then
  // remove the shell. A second tap while this runs is ignored. useCallback = keeps the same
  // function between redraws.
  const handleBack = useCallback(() => {
    if (backNavigationStartedRef.current) {
      return;
    }

    backNavigationStartedRef.current = true;

    // Show the cover.
    // Re-cover with the root retained shell first so stack pop never flashes
    // a laggy Quotes remount (same class as RegisterLaunch back cover).
    const coverRevision = beginQuoteInfoBackCover('market-statistics', symbol);

    // After one frame: go back (to Quotes if there is no history), then remove the cover after two
    // more frames.
    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, '/(tabs)/quotes');
      scheduleQuoteInfoBackCoverRemoval(coverRevision);
    });
  }, [router, symbol]);

  // Not ready yet: show the light shell. It only uses live prices while focused.
  if (!contentReady) {
    return (
      <QuoteInfoLaunchShell

        // Focus-gated: this branch also renders for the boot-prefetched route
        // instance, which must not hold a live per-tick quote subscription
        // while hidden. The root QuoteInfoLaunchHost cover carries the live
        // shell during the open transition.
        active={isScreenFocused}
        destination="market-statistics"
        symbol={symbol}
        onBack={handleBack}
        backLatencyLabel="quoteInfo.marketStatistics.initial.back"
      />
    );
  }

  // Ready: show the real screen.
  return <MarketStatisticsInteractiveContent onBack={handleBack} />;
}

/**
 * Props of the real screen: the Back action, an optional symbol (wins over the route address), and
 * an optional active flag (wins over the focus state).
 */
export type MarketStatisticsInteractiveContentProps = Readonly<{
  onBack: () => void;

  /** When set (launch host), wins over the route param. */
  symbol?: string;

  /**
   * Sidebar-style activity gate. When provided, live queries follow this flag
   * instead of navigation focus so a pre-mounted host can warm inactive and
   * reveal fully interactive content on the same tap turn.
   */
  active?: boolean;
}>;

/**
 * The real Market Statistics screen. "active" (the focus state by default) turns live data on and
 * off.
 */
export function MarketStatisticsInteractiveContent({
  onBack,
  symbol: symbolOverride,
  active: activeOverride,
}: MarketStatisticsInteractiveContentProps) {
  // Translation function for the texts.
  const { t } = useTranslation();

  // The symbol: the given one, else the one from the route address, cleaned.
  const { symbol: routeSymbol = 'EURUSD' } = useLocalSearchParams<{ symbol?: string }>();
  const symbol = useMemo(
    () => normalizeSymbol(symbolOverride || routeSymbol),
    [routeSymbol, symbolOverride],
  );

  // Theme colors, dark mode flag, and the space taken by the status bar and the bottom edge.
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();

  // Active = the given flag, or "this screen is in front".
  const isScreenFocused = useIsFocused();
  const active = activeOverride ?? isScreenFocused;
  const iosScrollPauseHandlers = useIosScrollPauseHandlers();

  // Live price, instrument details from the server, and today's daily candle, all only while
  // active.
  // Subscribe to live tick data and read the Quotes live snapshot (which holds REST-repaired backend volume).
  const liveQuotes = useMarketData([symbol], active);
  const liveSnapshot = useLiveQuoteSnapshot(symbol, active, Platform.OS === 'ios' ? 120 : 0);
  const { data: remoteMeta } = useInstrumentMeta(symbol, active);
  const { data: dailyRangeCandle = null } = useLatestDailyCandle(symbol, active);

  // One combined quote for the screen. Missing prices become NaN ("not a number") so the
  // formatters show "--".
  const q = useMemo<QuoteItem>(() => {
    // The live quote for this symbol, and its bid and ask.
    const live = liveQuotes[symbol] as Partial<QuoteItem> | undefined;
    const rawQuoteVolume = live?.volume ?? liveSnapshot?.volume;
    const resolvedVolume =
      rawQuoteVolume !== undefined && rawQuoteVolume > 0
        ? rawQuoteVolume
        : dailyRangeCandle && (dailyRangeCandle.volume > 0 || rawQuoteVolume === undefined)
          ? dailyRangeCandle.volume
          : rawQuoteVolume;
    const resolvedVolumeSource = live?.volume !== undefined ? live.volumeSource : liveSnapshot?.volumeSource;
    const bid = finiteOr(live?.bid ?? liveSnapshot?.bid, Number.NaN);
    const ask = finiteOr(live?.ask ?? liveSnapshot?.ask, Number.NaN);

    // Number of decimals, and the size of one point (server value first, else worked out from the
    // decimals).
    const digits = live?.digits ?? liveSnapshot?.digits ?? remoteMeta?.digits ?? 2;
    const point = remoteMeta?.point ?? live?.point ?? live?.tickSize ?? liveSnapshot?.point ?? (1 / Math.pow(10, digits));

    // Spread in points: the quote's spread, or (ask - bid) divided by the point size, or 0.
    const rawSpread = finiteOr(live?.spread ?? liveSnapshot?.spread, 0);
    const computedSpread = rawSpread > 0
      ? rawSpread
      : Number.isFinite(bid) && Number.isFinite(ask) && point > 0
        ? Math.round(Math.abs(ask - bid) / point)
        : 0;

    // Copy the live quote and replace the numbers with checked values. Contract size prefers the
    // server's instrument details.
    const base = {
      ...(liveSnapshot || {}),
      ...(live || {}),
      symbol,
      bid,
      ask,
      ...(resolvedVolume !== undefined ? { volume: resolvedVolume, volumeSource: resolvedVolumeSource ?? 'backend' } : {}),
      changePct: finiteOr(live?.changePct ?? liveSnapshot?.changePct, Number.NaN),
      high: finiteOr(live?.high ?? liveSnapshot?.high, Number.NaN),
      low: finiteOr(live?.low ?? liveSnapshot?.low, Number.NaN),

      // Contract size (server first) and swaps (overnight fees).
      contractSize: finiteOr(remoteMeta?.contractSize ?? live?.contractSize, 0),
      swapLong: finiteOr(live?.swapLong, Number.NaN),
      swapShort: finiteOr(live?.swapShort, Number.NaN),

      // The spread worked out above.
      spread: computedSpread,
    } as QuoteItem;

    // Server details are known: their contract size wins.
    if (remoteMeta) {
      base.contractSize = remoteMeta.contractSize ?? base.contractSize;
    }

    return base;
  }, [dailyRangeCandle, liveQuotes, liveSnapshot, symbol, remoteMeta]);

  // The day's high and low, where the price sits in that range, and the buyers/sellers split.
  const sentiment = useMemo(
    () => calculateMarketSentiment(q, dailyRangeCandle),
    [dailyRangeCandle, q],
  );

  // Day high and low of the bid price.
  const bidHigh = Number.isFinite(sentiment.dayHigh) ? sentiment.dayHigh : q.high;
  const bidLow = sentiment.dayLow !== Infinity ? sentiment.dayLow : q.low;

  // Ask high: worked out as the bid high plus the current spread (the server does not send a
  // separate ask high). NaN when the bid high is unknown.
  const askHigh = useMemo(() => {
    if (!Number.isFinite(bidHigh) || bidHigh <= 0) return Number.NaN;
    const spread = Number.isFinite(q.ask) && Number.isFinite(q.bid) ? q.ask - q.bid : 0;
    return bidHigh + spread;
  }, [bidHigh, q.ask, q.bid]);

  // Ask low: the bid low plus the current spread, in the same way.
  const askLow = useMemo(() => {
    if (!Number.isFinite(bidLow) || bidLow <= 0) return Number.NaN;
    const spread = Number.isFinite(q.ask) && Number.isFinite(q.bid) ? q.ask - q.bid : 0;
    return bidLow + spread;
  }, [bidLow, q.ask, q.bid]);

  // Open price: from today's daily candle when known, else the quote's open, close or bid.
  const openPrice = useMemo(() => {
    if (dailyRangeCandle) return dailyRangeCandle.open;
    return q.open ?? q.close ?? q.bid ?? 0;
  }, [dailyRangeCandle, q.bid, q.close, q.open]);

  // Close price: the quote's last price, else the bid.
  const closePrice = useMemo(() => {
    return q.close ?? q.bid ?? 0;
  }, [q.close, q.bid]);

  // Is the day's change up? Plus the decimals and the size of one point.
  const isUp = q.changePct >= 0;
  const priceDigits = q.digits ?? 2;
  const pip = 1 / Math.pow(10, priceDigits);

  // Mid price: halfway between bid and ask.
  const midPrice = ((q.bid || 0) + (q.ask || 0)) / 2;

  // How far the bid moved since the open, in price and in points.
  const absoluteChange = (q.bid || 0) - openPrice;
  const pointsChange = pip > 0 ? absoluteChange / pip : 0;

  // Where the price sits in the day's range (0-100), and the range size in percent of the low.
  const rangePositionPct = clampPercent(sentiment.rangePositionPct);
  const rangePct = bidLow > 0 && bidHigh > bidLow ? ((bidHigh - bidLow) / bidLow) * 100 : 0;

  // Time of the newest update.
  const latestTickAt = pickLatestTimestamp(q);

  // True when there is a valid price pair (both positive, ask not below bid).
  const hasQuotePrice = Number.isFinite(q.bid) && q.bid > 0 && Number.isFinite(q.ask) && q.ask >= q.bid;

  // Status chip text: Unavailable (no valid price), Closed (server forbids trading), Live (price
  // from the live websocket feed) or Snapshot (price from a one-time REST request). Red for
  // Unavailable/Closed, green otherwise.
  const marketStatusLabel = !hasQuotePrice
    ? t('Unavailable')
    : q.tradeAllowed === false
      ? t('Closed')
      : q.transport === 'websocket'
        ? t('Live')
        : t('Snapshot');

  const marketStatusColor = q.tradeAllowed === false || !hasQuotePrice ? T.down : T.up;

  // Instrument name, category and sector: from the server, else from the local table. Category and
  // sector are joined as "Category / Sector".
  const localMeta = useMemo(() => getMeta(symbol), [symbol]);
  const instrumentName = remoteMeta?.name ?? localMeta.name;
  const instrumentCategory = remoteMeta?.category ?? localMeta.category;
  const instrumentSector = remoteMeta?.sector ?? localMeta.sector;
  const instrumentDescriptor = [instrumentCategory, instrumentSector].filter(Boolean).map((part) => t(part)).join(' / ');

  // Did bid and ask go up or down since the previous tick? Used for the arrows and colors.
  const bidDirection = resolveDirection(q.bid, q.prevBid);
  const askDirection = resolveDirection(q.ask, q.prevAsk);

  // Change color (green up, red down, grey unknown) and the change texts ("+0.25%", "+12 pts").
  const hasDailyChange = Number.isFinite(q.changePct);
  const changeAccent = hasDailyChange ? (isUp ? T.up : T.down) : T.textMuted;
  const signedChange = formatBackendDailyChange(q.changePct);
  const signedPoints = `${pointsChange >= 0 ? '+' : ''}${pointsChange.toFixed(0)} ${t('pts')}`;

  // Rows of the Session Statistics table. High rows get a green marker, low rows a red one; close
  // is green when above the open, else red. Labels are translated when drawn.
  const rows: StatRow[] = useMemo(() => [
    { label: 'Bid high', value: formatMarketPrice(bidHigh), direction: 'up' },
    { label: 'Bid low', value: formatMarketPrice(bidLow), direction: 'down' },
    { label: 'Ask high', value: formatMarketPrice(askHigh), direction: 'up' },
    { label: 'Ask low', value: formatMarketPrice(askLow), direction: 'down' },
    { label: 'Open price', value: formatMarketPrice(openPrice), direction: 'neutral' },
    { label: 'Close price', value: formatMarketPrice(closePrice), direction: closePrice >= openPrice ? 'up' : 'down' },
    { label: 'Mid price', value: formatMarketPrice(midPrice), direction: 'neutral' },
    { label: 'Day Range', value: `${rangePct.toFixed(2)}%`, direction: 'neutral' },
  ], [askHigh, askLow, bidHigh, bidLow, closePrice, midPrice, openPrice, priceDigits, rangePct]);

  // Cells of the Market Overview grid.
  const overviewTiles: MetricTile[] = useMemo(() => [
    // Spread with at most 2 decimals.
    {
      label: 'Spread',
      value: parseFloat(Number(q.spread || 0).toFixed(2)).toString(),
      icon: 'swap-horizontal-outline',
    },

    // Day change in percent, with an up/down icon and color.
    {
      label: 'Change',
      value: signedChange,
      accent: changeAccent,
      icon: hasDailyChange ? (isUp ? 'trending-up-outline' : 'trending-down-outline') : 'remove-outline',
    },

    // Points moved since the open, green or red.
    {
      label: 'Points',
      value: signedPoints,
      accent: pointsChange >= 0 ? T.up : T.down,
      icon: 'analytics-outline',
    },

    // Volume traded.
    {
      label: 'Volume',
      value: formatVolume(q.volume),
      icon: 'bar-chart-outline',
    },

    // Number of decimals in the price.
    {
      label: 'Digits',
      value: String(priceDigits),
      icon: 'calculator-outline',
    },

    // Time of the newest price update.
    {
      label: 'Last Tick',
      value: formatTickTime(latestTickAt),
      icon: 'time-outline',
    },
  ], [changeAccent, hasDailyChange, isUp, latestTickAt, pointsChange, priceDigits, q.spread, q.volume, signedChange, signedPoints, T.down, T.up]);

  // Styles for the current theme, rebuilt only when the theme changes.
  const styles = useMemo(() => makeMarketStatisticsStyles(T, isDark), [T, isDark]);

  // Symbol for display, without "/".
  const displaySymbol = fmt.symbol(symbol);

  // Bid and ask price colors: green after a rise, red after a fall, normal text color otherwise.
  const bidColor = bidDirection === 'down' ? T.down : bidDirection === 'up' ? T.up : T.text;
  const askColor = askDirection === 'down' ? T.down : askDirection === 'up' ? T.up : T.text;

  // Color of the small marker in a statistics row.
  const markerColor = (direction: StatDirection) => {
    if (direction === 'up') return T.up;
    if (direction === 'down') return T.down;
    return T.textMuted;
  };

  return (
    // Whole screen.
    <View style={styles.root}>
      {/* Top bar, below the status bar: back arrow, centered title, and an empty box that keeps the
          title centered. */}
      <View
        style={[
          styles.headerContainer,
          { paddingTop: insets.top },
          Platform.OS === 'ios' && { paddingLeft: insets.left, paddingRight: insets.right },
        ]}
      >
        <View style={styles.headerRow}>
          {/* Back button. Reacts on touch-down for speed, with a larger touch area. */}
          <Pressable
            onPress={onBack}
            activateOnPressIn
            latencyLabel="quoteInfo.marketStatistics.back"
            latencyBudgetMs={50}
            unstable_pressDelay={0}
            hitSlop={15}
            style={styles.backButton}
          >
            <Ionicons name="arrow-back" size={24} color={T.text} />
          </Pressable>

          {/* Title "Market Statistics". */}
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle} numberOfLines={1}>{t('Market Statistics')}</Text>
          </View>
          <View style={styles.headerRightSpacer} />
        </View>
      </View>

      {/* Scrollable content, with room at the bottom for the phone's edge. Taps work even while the
          keyboard is open. */}
      <ScrollView
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        onScrollBeginDrag={iosScrollPauseHandlers.onScrollBeginDrag}
        onScrollEndDrag={iosScrollPauseHandlers.onScrollEndDrag}
        onMomentumScrollBegin={iosScrollPauseHandlers.onMomentumScrollBegin}
        onMomentumScrollEnd={iosScrollPauseHandlers.onMomentumScrollEnd}
        style={[
          styles.scrollView,
          Platform.OS === 'ios' && { paddingLeft: insets.left, paddingRight: insets.right },
        ]}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 28 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Main card. */}
        <View style={styles.heroPanel}>
          {/* Symbol row: chart icon, symbol, full name, category / sector, and the status chip. */}
          <View style={styles.instrumentRow}>
            <View style={styles.symbolMark}>
              <Ionicons name="stats-chart-outline" size={19} color={T.trading.buy.primary} />
            </View>
            <View style={styles.instrumentCopy}>
              <Text style={styles.symbolText} numberOfLines={1}>{displaySymbol}</Text>
              <Text style={styles.instrumentName} numberOfLines={1}>{instrumentName}</Text>
              <Text style={styles.instrumentDescriptor} numberOfLines={1}>{instrumentDescriptor}</Text>
            </View>

            {/* Status chip with a colored dot. */}
            <View style={[styles.marketChip, { borderColor: marketStatusColor }]}>
              <View style={[styles.marketDot, { backgroundColor: marketStatusColor }]} />
              <Text style={[styles.marketChipText, { color: marketStatusColor }]}>{marketStatusLabel}</Text>
            </View>
          </View>

          {/* Price band: BID on the left, ASK on the right, with a line between. */}
          <View style={styles.quoteBand}>
            {/* BID side: label with an up/down arrow (only after a change), the big bid price, and
                the bid day low / high. */}
            <View style={styles.quoteSide}>
              {/* "BID" label in red, with an arrow only when the bid just moved. */}
              <View style={styles.quoteLabelRow}>
                <Text style={[styles.quoteLabel, { color: T.down }]}>{t('BID')}</Text>
                {bidDirection !== 'neutral' && (
                  <Ionicons name={bidDirection === 'up' ? 'caret-up' : 'caret-down'} size={11} color={bidColor} />
                )}
              </View>

              {/* Big bid price, colored by its last move. Long prices shrink to fit. */}
              <Text style={[styles.quoteValue, { color: bidColor }]} numberOfLines={1} adjustsFontSizeToFit>
                {formatMarketPrice(q.bid)}
              </Text>

              {/* Small line: bid day low / high. */}
              <View style={styles.quoteMetaRow}>
                <Text style={styles.quoteMetaLabel}>{t('Low')}</Text>
                <Text style={styles.quoteMetaValue}>{formatMarketPrice(bidLow)}</Text>
                <Text style={styles.quoteMetaDivider}>/</Text>
                <Text style={styles.quoteMetaLabel}>{t('High')}</Text>
                <Text style={styles.quoteMetaValue}>{formatMarketPrice(bidHigh)}</Text>
              </View>
            </View>

            {/* Thin line between the two sides. */}
            <View style={styles.quoteDivider} />

            {/* ASK side: the same parts for the ask price. */}
            <View style={styles.quoteSide}>
              {/* "ASK" label in green, with an arrow only when the ask just moved. */}
              <View style={styles.quoteLabelRow}>
                <Text style={[styles.quoteLabel, { color: T.up }]}>{t('ASK')}</Text>
                {askDirection !== 'neutral' && (
                  <Ionicons name={askDirection === 'up' ? 'caret-up' : 'caret-down'} size={11} color={askColor} />
                )}
              </View>

              {/* Big ask price, colored by its last move. */}
              <Text style={[styles.quoteValue, { color: askColor }]} numberOfLines={1} adjustsFontSizeToFit>
                {formatMarketPrice(q.ask)}
              </Text>

              {/* Small line: ask day low / high (estimated from the bid range plus the spread). */}
              <View style={styles.quoteMetaRow}>
                <Text style={styles.quoteMetaLabel}>{t('Low')}</Text>
                <Text style={styles.quoteMetaValue}>{formatMarketPrice(askLow)}</Text>
                <Text style={styles.quoteMetaDivider}>/</Text>
                <Text style={styles.quoteMetaLabel}>{t('High')}</Text>
                <Text style={styles.quoteMetaValue}>{formatMarketPrice(askHigh)}</Text>
              </View>
            </View>
          </View>

          {/* Strip with three numbers: net change in percent, points since the open, and position
              in the day's range. */}
          <View style={styles.changeStrip}>
            {/* Net change in percent. */}
            <View style={styles.changeItem}>
              <Text style={styles.changeLabel} numberOfLines={1}>{t('Net Change')}</Text>
              <Text style={[styles.changeValue, { color: changeAccent }]} numberOfLines={1} adjustsFontSizeToFit>{signedChange}</Text>
            </View>
            <View style={styles.changeDivider} />

            {/* Points since the open, green or red. */}
            <View style={styles.changeItem}>
              <Text style={styles.changeLabel} numberOfLines={1}>{t('Points')}</Text>
              <Text style={[styles.changeValue, { color: pointsChange >= 0 ? T.up : T.down }]} numberOfLines={1} adjustsFontSizeToFit>{signedPoints}</Text>
            </View>
            <View style={styles.changeDivider} />

            {/* Position in the day's range, in percent. */}
            <View style={styles.changeItem}>
              <Text style={styles.changeLabel} numberOfLines={1}>{t('Range Position')}</Text>
              <Text style={styles.changeValue} numberOfLines={1} adjustsFontSizeToFit>{rangePositionPct.toFixed(0)}%</Text>
            </View>
          </View>
        </View>

        {/* "Session Statistics" panel: header with icon, title and "Realtime", then one row per
            statistic. */}
        <View style={styles.sectionPanel}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleRow}>
              <View style={styles.sectionIconBox}>
                <Ionicons name="pulse-outline" size={15} color={T.trading.buy.primary} />
              </View>
              <Text style={styles.sectionTitle}>{t('Session Statistics')}</Text>
            </View>
            <Text style={styles.sectionMeta}>{t('Realtime')}</Text>
          </View>

          {/* Each row: colored marker, translated label, and value. All rows except the last have a
              line below. */}
          {rows.map((row, index) => (
            <View key={row.label} style={[styles.statRow, index < rows.length - 1 && styles.statRowBorder]}>
              <View style={styles.statLeft}>
                {/* Small colored marker for the direction. */}
                <View style={[styles.rowMarker, { backgroundColor: markerColor(row.direction) }]} />
                <Text style={styles.statLabel}>{t(row.label)}</Text>
              </View>
              <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>
                {row.value}
              </Text>
            </View>
          ))}
        </View>

        {/* "Market Overview" panel: header with icon, title and the status text, then the grid. */}
        <View style={styles.sectionPanel}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleRow}>
              <View style={styles.sectionIconBox}>
                <Ionicons name="grid-outline" size={15} color={T.trading.buy.primary} />
              </View>
              <Text style={styles.sectionTitle}>{t('Market Overview')}</Text>
            </View>
            <Text style={styles.sectionMeta}>{marketStatusLabel}</Text>
          </View>

          {/* Two-column grid. Cells in the left column get a line on their right; all cells except
              the last row get a line below. */}
          <View style={styles.overviewGrid}>
            {overviewTiles.map((tile, index) => (
              <View
                key={tile.label}
                style={[
                  styles.overviewCell,
                  index % 2 === 0 && styles.overviewCellRightBorder,
                  index < overviewTiles.length - 2 && styles.overviewCellBottomBorder,
                ]}
              >
                {/* Icon and label, then the value (in the accent color when set). */}
                <View style={styles.overviewLabelRow}>
                  <Ionicons name={tile.icon} size={13} color={tile.accent ?? T.textMuted} />
                  <Text style={styles.overviewLabel}>{t(tile.label)}</Text>
                </View>

                {/* Cell value; long values shrink to fit. */}
                <Text
                  style={[styles.overviewValue, tile.accent ? { color: tile.accent } : null]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {tile.value}
                </Text>
              </View>
            ))}
          </View>
        </View>

        {/* "Day Range" panel: header with the range in percent, low / current / high prices, and
            the bar. */}
        <View style={styles.rangePanel}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleRow}>
              <View style={styles.sectionIconBox}>
                <Ionicons name="resize-outline" size={15} color={T.trading.buy.primary} />
              </View>
              <Text style={styles.sectionTitle}>{t('Day Range')}</Text>
            </View>
            <Text style={styles.sectionMeta}>{rangePct.toFixed(2)}%</Text>
          </View>

          {/* Low on the left, current bid in the middle (change color), high on the right. */}
          <View style={styles.rangeValueRow}>
            {/* Day low. */}
            <View style={styles.rangeValueBlock}>
              <Text style={styles.rangeLabelSmall}>{t('LOW')}</Text>
              <Text style={styles.rangeLabelValue}>{formatMarketPrice(bidLow)}</Text>
            </View>

            {/* Current bid, in the change color. */}
            <View style={[styles.rangeValueBlock, styles.rangeValueBlockCenter]}>
              <Text style={styles.rangeLabelSmall}>{t('CURRENT')}</Text>
              <Text style={[styles.rangeLabelValue, { color: changeAccent }]}>{formatMarketPrice(q.bid)}</Text>
            </View>

            {/* Day high. */}
            <View style={[styles.rangeValueBlock, styles.rangeValueBlockRight]}>
              <Text style={styles.rangeLabelSmall}>{t('HIGH')}</Text>
              <Text style={styles.rangeLabelValue}>{formatMarketPrice(bidHigh)}</Text>
            </View>
          </View>

          {/* The bar: filled from the left up to the price position, with a round knob at that
              position. */}
          <View style={styles.rangeTrack}>
            {/* Colored fill from the left up to the price position. */}
            <View
              style={[
                styles.rangeFill,
                {
                  width: `${rangePositionPct}%` as any,
                  backgroundColor: changeAccent,
                },
              ]}
            />

            {/* Round knob at the price position. */}
            <View
              style={[
                styles.rangeKnob,
                {
                  left: `${rangePositionPct}%` as any,
                  borderColor: changeAccent,
                },
              ]}
            />
          </View>
        </View>

        {/* "Market Sentiment" panel ("Range model" means the split is calculated from the day's
            range, not real order data). */}
        <View style={styles.sentimentPanel}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleRow}>
              <View style={styles.sectionIconBox}>
                <Ionicons name="people-outline" size={15} color={T.trading.buy.primary} />
              </View>
              <Text style={styles.sectionTitle}>{t('Market Sentiment')}</Text>
            </View>
            <Text style={styles.sectionMeta}>{t('Range model')}</Text>
          </View>

          {/* Buyers percent (green), a two-color bar sized by the two percents, and sellers percent
              (red). */}
          <View style={styles.sentimentBarRow}>
            <Text style={[styles.sentimentPct, { color: T.up }]}>
              {sentiment.buyPct.toFixed(0)}%
            </Text>

            {/* The two-color bar: green part for buyers, red part for sellers. */}
            <View style={styles.sentimentTrack}>
              <View style={[styles.sentimentFillLeft, { width: `${sentiment.buyPct}%` as any, backgroundColor: T.up }]} />
              <View style={[styles.sentimentFillRight, { width: `${sentiment.sellPct}%` as any, backgroundColor: T.down }]} />
            </View>
            <Text style={[styles.sentimentPct, { color: T.down }]}>
              {sentiment.sellPct.toFixed(0)}%
            </Text>
          </View>

          {/* BUYERS and SELLERS labels. */}
          <View style={styles.sentimentLabels}>
            <Text style={[styles.sentimentLabel, { color: T.up }]}>{t('BUYERS')}</Text>
            <Text style={[styles.sentimentLabel, { color: T.down }]}>{t('SELLERS')}</Text>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
