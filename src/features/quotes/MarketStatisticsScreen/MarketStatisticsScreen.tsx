// =============================================================================
// FILE: MarketStatisticsScreen.tsx
//
// Dedicated "Market Statistics" screen — pure real-time price & session analytics
// with zero internal duplication and zero static contract rules (those live on
// Properties /quotes/properties, while trade execution lives on Quote Details
// /quotes/details).
//
// Sections top to bottom:
// - Native Apple HIG borderless top bar with glass back orb (iOS) / standard bar (Android)
// - Pure typographic instrument masthead (symbol, live status, full name, category · sector)
// - Live read-only BID / ASK split-pip tick card + integrated 3-col strip (Net Change · Points · Spread)
// - Unified Session Prices key-value list (Bid High/Low, Ask High/Low, Open, Prev Close, Mid, Volume, Last Tick)
// - Day Range card (range %, position %, precision track, Low / Current / High endpoints)
// =============================================================================

import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { ScrollView, Text, View, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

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
import { resolveQuoteDayRange } from '../../../domain/marketSentiment';
import { useTranslation } from '../../../i18n/useTranslation';
import { IosGlassSurface } from '../../../ui/components/IosGlassSurface';
import { splitIosTicketPrice } from '../../trade/OrderTicketIosLayout';
import { getMeta } from '../instrumentMeta';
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

const MARKET_STATS_IOS_HEADER = Platform.OS === 'ios';

type StatDirection = 'up' | 'down' | 'neutral';

type StatRow = {
  label: string;
  value: string;
};

const clampPercent = (value: number) => Math.min(100, Math.max(0, value));

const finiteOr = (value: number | undefined | null, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const formatVolume = (volume?: number) => {
  if (typeof volume !== 'number' || !Number.isFinite(volume)) return '--';
  if (volume >= 1_000_000) return `${(volume / 1_000_000).toFixed(2)}M`;
  if (volume >= 1_000) return `${(volume / 1_000).toFixed(1)}K`;
  return volume.toLocaleString();
};

const formatMarketPrice = (value: number | undefined, digits?: number) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? formatBackendPrice(value, '--', digits)
    : '--';

const formatMidPrice = (value: number | undefined, digits: number) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '--';
  const scale = Math.pow(10, digits);
  const hasHalfPoint = Math.abs(value * scale - Math.round(value * scale)) > 1e-6;
  return formatBackendPrice(value, '--', hasHalfPoint ? Math.min(digits + 1, 6) : digits);
};

const formatTickTime = (timestamp?: number) => {
  if (!timestamp || !Number.isFinite(timestamp)) return '--';
  return new Date(timestamp).toLocaleTimeString('en-GB', { hour12: false });
};

const pickLatestTimestamp = (quote: QuoteItem) => {
  const candidates = [
    quote.lastReceivedAt,
    quote.lastTickAt,
    quote.feedTickAt,
    quote.lastPriceChangedAt,
  ].filter((value): value is number => typeof value === 'number' && Number.isFinite(value));

  return candidates.length > 0 ? Math.max(...candidates) : undefined;
};

const resolveDirection = (current: number, previous?: number): StatDirection => {
  if (typeof previous !== 'number' || !Number.isFinite(previous)) return 'neutral';
  if (current > previous) return 'up';
  if (current < previous) return 'down';
  return 'neutral';
};

/**
 * Route component for /quotes/market-statistics. Paints the lightweight launch shell until
 * focused, then mounts the full interactive Market Statistics body.
 */
export function MarketStatisticsScreen() {
  const isScreenFocused = useIsFocused();

  const launchSnapshot = useSyncExternalStore(
    quoteInfoLaunchController.subscribe,
    quoteInfoLaunchController.getSnapshot,
    quoteInfoLaunchController.getSnapshot,
  );

  const launchCovers = launchSnapshot.visible
    && launchSnapshot.destination === 'market-statistics';

  const deferredReady = useDeferredRouteContentReady(0, isScreenFocused);

  const bodyMountedRef = useRef(false);
  if (!isScreenFocused) {
    bodyMountedRef.current = false;
  } else if (deferredReady || launchCovers) {
    bodyMountedRef.current = true;
  }

  const contentReady = isScreenFocused && bodyMountedRef.current;

  const { symbol: routeSymbol = 'EURUSD' } = useLocalSearchParams<{ symbol?: string }>();
  const symbol = useMemo(() => normalizeSymbol(routeSymbol), [routeSymbol]);
  const router = useRouter();

  const wasFocusedRef = useRef(false);
  const backNavigationStartedRef = useRef(false);

  useEffect(() => {
    if (isScreenFocused) {
      wasFocusedRef.current = true;
      backNavigationStartedRef.current = false;

      if (contentReady) {
        markQuoteInfoLaunchCovered('market-statistics');
      }

      return;
    }

    if (wasFocusedRef.current) {
      wasFocusedRef.current = false;
      if (!backNavigationStartedRef.current) {
        completeQuoteInfoLaunch('market-statistics');
      }
    }
  }, [contentReady, isScreenFocused]);

  const handleBack = useCallback(() => {
    if (backNavigationStartedRef.current) {
      return;
    }

    backNavigationStartedRef.current = true;

    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      safeRouterBack(router, '/(tabs)/quotes');
      return;
    }

    const coverRevision = beginQuoteInfoBackCover('market-statistics', symbol);

    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, '/(tabs)/quotes');
      scheduleQuoteInfoBackCoverRemoval(coverRevision);
    });
  }, [router, symbol]);

  if (!contentReady) {
    return (
      <QuoteInfoLaunchShell
        active={isScreenFocused}
        destination="market-statistics"
        symbol={symbol}
        onBack={handleBack}
        backLatencyLabel="quoteInfo.marketStatistics.initial.back"
      />
    );
  }

  return <MarketStatisticsInteractiveContent onBack={handleBack} />;
}

export type MarketStatisticsInteractiveContentProps = Readonly<{
  onBack: () => void;
  symbol?: string;
  active?: boolean;
}>;

export function MarketStatisticsInteractiveContent({
  onBack,
  symbol: symbolOverride,
  active: activeOverride,
}: MarketStatisticsInteractiveContentProps) {
  const { t } = useTranslation();

  const { symbol: routeSymbol = 'EURUSD' } = useLocalSearchParams<{ symbol?: string }>();
  const symbol = useMemo(
    () => normalizeSymbol(symbolOverride || routeSymbol),
    [routeSymbol, symbolOverride],
  );

  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();

  const isScreenFocused = useIsFocused();
  const active = activeOverride ?? isScreenFocused;
  const iosScrollPauseHandlers = useIosScrollPauseHandlers();

  const liveQuotes = useMarketData([symbol], active);
  const liveSnapshot = useLiveQuoteSnapshot(symbol, active, Platform.OS === 'ios' ? 33 : 0);
  const { data: remoteMeta } = useInstrumentMeta(symbol, active);
  const { data: dailyRangeCandle = null } = useLatestDailyCandle(symbol, active);

  const q = useMemo<QuoteItem>(() => {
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

    const digits = live?.digits ?? liveSnapshot?.digits ?? remoteMeta?.digits ?? 2;
    const point = remoteMeta?.point ?? live?.point ?? live?.tickSize ?? liveSnapshot?.point ?? (1 / Math.pow(10, digits));

    const rawSpread = finiteOr(live?.spread ?? liveSnapshot?.spread, 0);
    const computedSpread = rawSpread > 0
      ? rawSpread
      : Number.isFinite(bid) && Number.isFinite(ask) && point > 0
        ? Math.round(Math.abs(ask - bid) / point)
        : 0;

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
      contractSize: finiteOr(remoteMeta?.contractSize ?? live?.contractSize, 0),
      swapLong: finiteOr(live?.swapLong, Number.NaN),
      swapShort: finiteOr(live?.swapShort, Number.NaN),
      spread: computedSpread,
    } as QuoteItem;

    if (remoteMeta) {
      base.contractSize = remoteMeta.contractSize ?? base.contractSize;
    }

    return base;
  }, [dailyRangeCandle, liveQuotes, liveSnapshot, symbol, remoteMeta]);

  const quoteForRange = useMemo(
    () => ({
      bid: q.bid,
      high: (liveSnapshot as { bidHigh?: number } | undefined)?.bidHigh ?? q.high,
      low: (liveSnapshot as { bidLow?: number } | undefined)?.bidLow ?? q.low,
    }),
    [liveSnapshot, q.bid, q.high, q.low],
  );

  const dayRange = useMemo(
    () => resolveQuoteDayRange(quoteForRange, dailyRangeCandle),
    [dailyRangeCandle, quoteForRange],
  );

  const bidHigh = Number.isFinite(dayRange.dayHigh) && dayRange.dayHigh > 0 ? dayRange.dayHigh : q.high;
  const bidLow = dayRange.dayLow !== Infinity ? dayRange.dayLow : q.low;

  const askHigh = useMemo(() => {
    const candidate = (liveSnapshot as { askHigh?: number } | undefined)?.askHigh
      ?? (q as { askHigh?: number }).askHigh;
    return typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0
      ? candidate
      : Number.NaN;
  }, [liveSnapshot, q]);

  const askLow = useMemo(() => {
    const candidate = (liveSnapshot as { askLow?: number } | undefined)?.askLow
      ?? (q as { askLow?: number }).askLow;
    return typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0
      ? candidate
      : Number.NaN;
  }, [liveSnapshot, q]);

  const openPrice = useMemo(() => {
    if (dailyRangeCandle && Number.isFinite(dailyRangeCandle.open) && dailyRangeCandle.open > 0) {
      return dailyRangeCandle.open;
    }
    const snapshotOpen = (liveSnapshot as { dailyOpen?: number } | undefined)?.dailyOpen ?? liveSnapshot?.open;
    const candidate = q.open ?? snapshotOpen;
    return typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0
      ? candidate
      : Number.NaN;
  }, [dailyRangeCandle, liveSnapshot, q.open]);

  const previousClosePrice = useMemo(() => {
    const candidate = (liveSnapshot as { previousClose?: number } | undefined)?.previousClose
      ?? (q as { previousClose?: number }).previousClose;
    return typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0
      ? candidate
      : Number.NaN;
  }, [liveSnapshot, q]);

  const isUp = q.changePct > -0.005;
  const priceDigits = q.digits ?? 2;
  const pip = 1 / Math.pow(10, priceDigits);
  const midPrice = ((q.bid || 0) + (q.ask || 0)) / 2;

  const dailyReferencePrice = Number.isFinite(previousClosePrice) && previousClosePrice > 0
    ? previousClosePrice
    : openPrice;
  const absoluteChange = Number.isFinite(q.bid) && q.bid > 0 && Number.isFinite(dailyReferencePrice) && dailyReferencePrice > 0
    ? q.bid - dailyReferencePrice
    : Number.NaN;
  const pointsChange = pip > 0 && Number.isFinite(absoluteChange) ? absoluteChange / pip : Number.NaN;
  const roundedPoints = Number.isFinite(pointsChange) ? (Math.round(pointsChange) || 0) : Number.NaN;

  const rangeSpan = bidHigh - bidLow;
  const rangePositionPct =
    !Number.isFinite(midPrice) || !Number.isFinite(bidLow) || rangeSpan <= 0
      ? 50
      : clampPercent(((midPrice - bidLow) / rangeSpan) * 100);
  const rangePct = bidLow > 0 && bidHigh > bidLow ? ((bidHigh - bidLow) / bidLow) * 100 : 0;

  const latestTickAt = pickLatestTimestamp(q);
  const hasQuotePrice = Number.isFinite(q.bid) && q.bid > 0 && Number.isFinite(q.ask) && q.ask >= q.bid;

  const liveEmerald = isDark ? '#22C55E' : '#16A34A';
  const snapshotAmber = isDark ? '#F59E0B' : '#D97706';
  const isFeedLive = hasQuotePrice && q.tradeAllowed !== false && q.transport === 'websocket';
  const isFeedSnapshot = hasQuotePrice && q.tradeAllowed !== false && q.transport !== 'websocket';

  const marketStatusLabel = !hasQuotePrice
    ? t('Unavailable')
    : q.tradeAllowed === false
      ? t('Closed')
      : isFeedLive
        ? t('Live')
        : t('Snapshot');

  const marketStatusColor = isFeedLive
    ? liveEmerald
    : isFeedSnapshot
      ? snapshotAmber
      : q.tradeAllowed === false
        ? T.down
        : T.textMuted;
  const marketStatusBg = isFeedLive
    ? (isDark ? 'rgba(34,197,94,0.12)' : 'rgba(22,163,74,0.10)')
    : isFeedSnapshot
      ? (isDark ? 'rgba(245,158,11,0.12)' : 'rgba(217,119,6,0.10)')
      : q.tradeAllowed === false
        ? (isDark ? 'rgba(239,68,68,0.12)' : 'rgba(220,38,38,0.08)')
        : (isDark ? 'rgba(148,163,184,0.12)' : 'rgba(100,116,139,0.10)');
  const marketStatusBorder = isFeedLive
    ? (isDark ? 'rgba(34,197,94,0.28)' : 'rgba(22,163,74,0.22)')
    : isFeedSnapshot
      ? (isDark ? 'rgba(245,158,11,0.28)' : 'rgba(217,119,6,0.22)')
      : q.tradeAllowed === false
        ? (isDark ? 'rgba(239,68,68,0.26)' : 'rgba(220,38,38,0.20)')
        : (isDark ? 'rgba(148,163,184,0.22)' : 'rgba(100,116,139,0.18)');

  const localMeta = useMemo(() => getMeta(symbol), [symbol]);
  const instrumentName = remoteMeta?.name ?? localMeta.name;
  const instrumentCategory = remoteMeta?.category ?? localMeta.category;
  const instrumentSector = remoteMeta?.sector ?? localMeta.sector;
  const instrumentDescriptor = [instrumentCategory, instrumentSector]
    .filter(Boolean)
    .map((part) => t(part))
    .join(' · ');

  const bidDirection = resolveDirection(q.bid, q.prevBid);
  const askDirection = resolveDirection(q.ask, q.prevAsk);

  const hasDailyChange = Number.isFinite(q.changePct);
  const changeAccent = hasDailyChange ? (isUp ? T.up : T.down) : T.textMuted;
  const signedChange = formatBackendDailyChange(q.changePct);
  const signedPoints = Number.isFinite(roundedPoints)
    ? `${roundedPoints > 0 ? '+' : ''}${roundedPoints.toLocaleString()} ${t('pts')}`
    : '--';
  const pointsAccent = !Number.isFinite(roundedPoints)
    ? T.textMuted
    : roundedPoints < 0
      ? T.down
      : T.up;
  const spreadPointsText = parseFloat(Number(q.spread || 0).toFixed(2)).toString();

  // Unified Session Prices — every live session metric listed once with fixed instrument decimal precision.
  const sessionRows: StatRow[] = useMemo(() => [
    { label: 'Bid High', value: formatMarketPrice(bidHigh, priceDigits) },
    { label: 'Bid Low', value: formatMarketPrice(bidLow, priceDigits) },
    { label: 'Ask High', value: formatMarketPrice(askHigh, priceDigits) },
    { label: 'Ask Low', value: formatMarketPrice(askLow, priceDigits) },
    { label: 'Open Price', value: formatMarketPrice(openPrice, priceDigits) },
    { label: 'Prev Close', value: formatMarketPrice(previousClosePrice, priceDigits) },
    { label: 'Mid Price', value: formatMidPrice(midPrice, priceDigits) },
    { label: 'Volume', value: formatVolume(q.volume) },
    { label: 'Last Tick', value: formatTickTime(latestTickAt) },
  ], [askHigh, askLow, bidHigh, bidLow, latestTickAt, midPrice, openPrice, previousClosePrice, priceDigits, q.volume]);

  const styles = useMemo(() => makeMarketStatisticsStyles(T, isDark), [T, isDark]);
  const displaySymbol = fmt.symbol(symbol);

  const bidText = formatMarketPrice(q.bid, priceDigits);
  const askText = formatMarketPrice(q.ask, priceDigits);
  const bidSplit = splitIosTicketPrice(bidText);
  const askSplit = splitIosTicketPrice(askText);

  // Unified institutional live-tick coloring: emerald green on uptick, crimson on downtick, neutral primary when unchanged.
  const bidTickColor = bidDirection === 'down' ? T.down : bidDirection === 'up' ? liveEmerald : T.text;
  const askTickColor = askDirection === 'down' ? T.down : askDirection === 'up' ? liveEmerald : T.text;

  return (
    <View style={styles.root}>
      {/* Native Apple HIG borderless header on iOS; clean bordered bar on Android. */}
      <View
        style={[
          styles.headerContainer,
          {
            paddingTop: insets.top,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        <View style={styles.headerRow}>
          <View style={styles.headerSideSlot}>
          <Pressable
            onPress={onBack}
            activateOnPressIn
            latencyLabel="quoteInfo.marketStatistics.back"
            latencyBudgetMs={50}
            unstable_pressDelay={0}
            hitSlop={15}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel={t('Back')}
          >
            {MARKET_STATS_IOS_HEADER ? (
              <IosGlassSurface
                active={active}
                isDark={isDark}
                radius={18}
                solidColor={T.glass1}
                solidBorderColor={T.border}
              />
            ) : null}
            <Ionicons
              name={MARKET_STATS_IOS_HEADER ? 'chevron-back' : 'arrow-back'}
              size={MARKET_STATS_IOS_HEADER ? 21 : 24}
              color={T.text}
              style={MARKET_STATS_IOS_HEADER ? { marginLeft: -1 } : undefined}
            />
          </Pressable>
          </View>

          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle} numberOfLines={1}>{t('Market Statistics')}</Text>
          </View>

          <View style={styles.headerRightSpacer} />
        </View>
      </View>

      <ScrollView
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        onScrollBeginDrag={iosScrollPauseHandlers.onScrollBeginDrag}
        onScrollEndDrag={iosScrollPauseHandlers.onScrollEndDrag}
        onMomentumScrollBegin={iosScrollPauseHandlers.onMomentumScrollBegin}
        onMomentumScrollEnd={iosScrollPauseHandlers.onMomentumScrollEnd}
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingBottom: Math.max(28, insets.bottom + 14),
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Pure typographic instrument masthead */}
        <View style={styles.masthead}>
          <View style={styles.mastheadTopRow}>
            <Text style={styles.symbolText} numberOfLines={1}>{displaySymbol}</Text>
            <View style={[styles.statusRow, { backgroundColor: marketStatusBg, borderColor: marketStatusBorder }]}>
              <View style={[styles.statusDot, { backgroundColor: marketStatusColor }]} />
              <Text style={[styles.statusText, { color: marketStatusColor }]}>{marketStatusLabel}</Text>
            </View>
          </View>

          <Text style={styles.instrumentName} numberOfLines={1}>{instrumentName}</Text>
          {instrumentDescriptor ? (
            <Text style={styles.instrumentDescriptor} numberOfLines={1}>{instrumentDescriptor}</Text>
          ) : null}
        </View>

        {/* Live read-only BID / ASK tick card + integrated 3-col performance strip (Net Change · Points · Spread) */}
        <View style={styles.card}>
          <View style={styles.quoteRow}>
            <View style={styles.quoteSide}>
              <View style={styles.quoteLabelRow}>
                <Text style={styles.quoteLabel}>{t('BID')}</Text>
                {bidDirection !== 'neutral' ? (
                  <Ionicons name={bidDirection === 'up' ? 'caret-up' : 'caret-down'} size={11} color={bidTickColor} />
                ) : null}
              </View>
              <View style={styles.quotePriceLine}>
                <Text style={styles.quotePriceLead} numberOfLines={1}>{bidSplit.lead}</Text>
                {bidSplit.big ? (
                  <Text style={[styles.quotePriceBig, { color: bidTickColor }]} numberOfLines={1}>{bidSplit.big}</Text>
                ) : null}
                {bidSplit.raised ? (
                  <Text style={[styles.quotePriceRaised, { color: bidTickColor }]} numberOfLines={1}>{bidSplit.raised}</Text>
                ) : null}
              </View>
            </View>

            <View style={styles.quoteDivider} />

            <View style={styles.quoteSide}>
              <View style={styles.quoteLabelRow}>
                <Text style={styles.quoteLabel}>{t('ASK')}</Text>
                {askDirection !== 'neutral' ? (
                  <Ionicons name={askDirection === 'up' ? 'caret-up' : 'caret-down'} size={11} color={askTickColor} />
                ) : null}
              </View>
              <View style={styles.quotePriceLine}>
                <Text style={styles.quotePriceLead} numberOfLines={1}>{askSplit.lead}</Text>
                {askSplit.big ? (
                  <Text style={[styles.quotePriceBig, { color: askTickColor }]} numberOfLines={1}>{askSplit.big}</Text>
                ) : null}
                {askSplit.raised ? (
                  <Text style={[styles.quotePriceRaised, { color: askTickColor }]} numberOfLines={1}>{askSplit.raised}</Text>
                ) : null}
              </View>
            </View>
          </View>

          <View style={styles.perfStrip}>
            <View style={styles.perfItem}>
              <Text style={styles.perfLabel} numberOfLines={1}>{t('Net Change')}</Text>
              <Text style={[styles.perfValue, { color: changeAccent }]} numberOfLines={1} adjustsFontSizeToFit>
                {signedChange}
              </Text>
            </View>
            <View style={styles.perfDivider} />
            <View style={styles.perfItem}>
              <Text style={styles.perfLabel} numberOfLines={1}>{t('Points')}</Text>
              <Text style={[styles.perfValue, { color: pointsAccent }]} numberOfLines={1} adjustsFontSizeToFit>
                {signedPoints}
              </Text>
            </View>
            <View style={styles.perfDivider} />
            <View style={styles.perfItem}>
              <Text style={styles.perfLabel} numberOfLines={1}>{t('Spread')}</Text>
              <Text style={styles.perfValue} numberOfLines={1} adjustsFontSizeToFit>
                {spreadPointsText} {t('pts')}
              </Text>
            </View>
          </View>
        </View>

        {/* Unified Session Prices table (every real-time session figure shown once) */}
        <View style={styles.sectionLabelRow}>
          <Text style={styles.sectionLabel}>{t('Session Prices')}</Text>
          <Text style={styles.sectionMeta}>{t('Realtime')}</Text>
        </View>
        <View style={styles.card}>
          {sessionRows.map((row, index) => (
            <View key={row.label} style={[styles.statRow, index < sessionRows.length - 1 && styles.statRowBorder]}>
              <Text style={styles.statLabel} numberOfLines={1}>{t(row.label)}</Text>
              <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>
                {row.value}
              </Text>
            </View>
          ))}
        </View>

        {/* Precision neutral Day Range caliper card */}
        <View style={styles.analyticsCard}>
          <View style={styles.analyticsHeader}>
            <Text style={styles.analyticsTitle}>{t('Day Range')}</Text>
            <Text style={styles.analyticsReadout} numberOfLines={1}>
              {rangePct.toFixed(2)}%
              <Text style={styles.analyticsReadoutMuted}> · {t('Pos')} {rangePositionPct.toFixed(0)}%</Text>
            </Text>
          </View>

          <View style={styles.rangeTrackWrap}>
            <View style={styles.rangeTrack}>
              <View
                style={[
                  styles.rangeFill,
                  { width: `${rangePositionPct}%` as any },
                ]}
              />
              <View
                style={[
                  styles.rangeKnob,
                  { left: `${rangePositionPct}%` as any },
                ]}
              />
            </View>
          </View>

          <View style={styles.rangeEndpointsRow}>
            <View style={styles.rangeEndpointBlock}>
              <Text style={styles.rangeEndpointLabel}>{t('Low')}</Text>
              <Text style={styles.rangeEndpointValue} numberOfLines={1} adjustsFontSizeToFit>
                {formatMarketPrice(bidLow, priceDigits)}
              </Text>
            </View>

            <View style={[styles.rangeEndpointBlock, styles.rangeEndpointCenter]}>
              <Text style={styles.rangeEndpointLabel}>{t('Current')}</Text>
              <Text style={styles.rangeEndpointValue} numberOfLines={1} adjustsFontSizeToFit>
                {bidText}
              </Text>
            </View>

            <View style={[styles.rangeEndpointBlock, styles.rangeEndpointRight]}>
              <Text style={styles.rangeEndpointLabel}>{t('High')}</Text>
              <Text style={styles.rangeEndpointValue} numberOfLines={1} adjustsFontSizeToFit>
                {formatMarketPrice(bidHigh, priceDigits)}
              </Text>
            </View>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
