// =============================================================================
// FILE: HistoryNetProfitLossScreen.tsx
//
// What this file does:
// The "Closed Trade Net P/L" screen. It opens when the user taps the Net P/L pill on the Positions
// tab of the History screen, and explains where the profit/loss (P/L) of the chosen period comes
// from.
//
// What the user sees (top to bottom):
// - A top bar with a back arrow and the title.
// - A loading or error line with a Retry button, when needed.
// - A large card with the net P/L of all closed trades (green or red) and three chips:
//   number of trades, total lots (trade size) and the chosen date range.
// - "Top Movers": the single best and the single worst closed trade.
// - "History Snapshot": balance, estimated deposit, closed P/L, swap, commission and range.
// - Four small cards: number of winning, losing, buy and sell trades.
// - "Contribution": net, gross winners, gross losers and the closed P/L from the history totals.
// - The list of closed trades, newest first. More rows are added as the user scrolls down.
//
// Trading words: a closed trade (closed position) is a finished trade; net P/L is profit plus swap
// (overnight fee), commission and fee. Lots are the trade size.
//
// Data: the same closed-trade sources as the History screen (the server's closed positions plus
// trades rebuilt from deals), cut to the date range saved by the History filter. Totals for the
// snapshot come from historyMoney.
// =============================================================================

// Imports: the app's fast button (used as "Pressable"), icons, a gradient background, navigation,
// React tools, data queries, the history helpers in this folder, state stores, theme and
// formatting helpers.
import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View, Platform, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePositionHistoryQuery } from '../../query/positions';
import { useAccountDealsQuery } from '../../query/deals';
import { useAccountSummary } from '../../query/account';
import { ClosedPosition } from '../../api/positions';
import { coerceTimestampToMs, filterClosedRecordsByDateRange, resolveEffectiveHistoryDateRange } from './historyDateRange';
import { deriveClosedPositionsFromDeals, mergeClosedPositionSources } from './derivedClosedPositions';
import { useResolvedTradingLogin } from '../../state/tradingLogin';
import { useLiveAccountState } from '../../state/liveAccountState';
import { useIsDarkTheme } from '../../state/themeMode';
import { useUserPreferences } from '../../state/userPreferences';
import { spacing , FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/index';
import { ThemeColors } from '../../ui/theme/glass';
import { useTheme } from '../../ui/theme/useTheme';
import { fmt } from '../../utils/format';
import { formatBackendPrice } from '../../utils/backendPrice';
import { formatBrokerTime } from '../../utils/brokerTime';
import { useTranslation } from '../../i18n/useTranslation';
import { safeRouterBack } from '../../utils/navigation';
import { useDeferredRouteContentReady } from '../../ui/components/DeferredRouteMount';
import { calculateHistoryMoneySummary } from './historyMoney';

// Inputs for one "label ... value" line in a card. "border" draws a thin line above it.
type SnapshotRowProps = {
  label: string;
  value: string;
  color?: string;
  border?: boolean;
  styles: ReturnType<typeof makeStyles>;
  T: ThemeColors;
};

// Inputs for one small stat card: label, big value, small hint text and value color.
type StatCardProps = {
  label: string;
  value: string;
  hint: string;
  color: string;
  styles: ReturnType<typeof makeStyles>;
  T: ThemeColors;
};

// A closed trade with its net P/L, size and side already worked out as clean values.
type ClosedHistoryPosition = ClosedPosition & {
  netPnl: number;
  volume: number;
  side: 'buy' | 'sell';
};

// Inputs for one row of the closed-trades list. "isLast" hides the divider under the last row.
type ClosedTradePnlRowProps = {
  position: ClosedHistoryPosition;
  index: number;
  isLast: boolean;
  isDark: boolean;
  styles: ReturnType<typeof makeStyles>;
  T: ThemeColors;
  t: (key: string) => string;
};

// One "label ... value" line, with an optional line above it and an optional value color.
function SnapshotRow({ label, value, color, border = false, styles, T }: SnapshotRowProps) {
  return (
    <View style={[styles.snapshotRow, border && styles.snapshotRowBorder, border && { borderTopColor: T.borderSubtle }]}>
      <Text style={[styles.snapshotLabel, { color: T.textMuted }]}>{label}</Text>
      <Text style={[styles.snapshotValue, { color: color ?? T.text }]}>{value}</Text>
    </View>
  );
}

// One small stat card: label on top, big colored value, and a hint below.
function StatCard({ label, value, hint, color, styles, T }: StatCardProps) {
  return (
    <View style={[styles.statCard, { borderColor: T.border, backgroundColor: T.glass1 }]}>
      <Text style={[styles.statLabel, { color: T.textMuted }]}>{label}</Text>
      <Text style={[styles.statValue, { color }]}>{value}</Text>
      <Text style={[styles.statHint, { color: T.textDimmed }]}>{hint}</Text>
    </View>
  );
}

// Reads a real number from a number or number text; anything else gives undefined.
function toOptionalFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return undefined;
}

// Same, but gives 0 instead of undefined.
function toFiniteNumber(value: unknown): number {
  return toOptionalFiniteNumber(value) ?? 0;
}

// Reads a time value: a number, number text turned into a number, or other text kept as it is.
function resolveTimestampValue(value: unknown): number | string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }

    return value.trim();
  }

  return undefined;
}

// Turns any time into milliseconds for sorting; unreadable times count as 0 (oldest).
function resolveTimestampSortMs(value: number | string | undefined): number {
  return coerceTimestampToMs(value) ?? 0;
}

// Returns the first usable time found under any of the given field names.
function pickClosedPositionTimestamp(
  position: ClosedPosition,
  keys: string[],
): number | string | undefined {
  const source = position as unknown as Record<string, unknown>;

  for (const key of keys) {
    const value = resolveTimestampValue(source[key]);
    if (value !== undefined) {
      return value;
    }
  }

  return undefined;
}

// Net P/L of one closed trade.
function resolveClosedPositionNetPnl(position: ClosedPosition): number {
  const source = position as unknown as Record<string, unknown>;
  const netProfit = toOptionalFiniteNumber(source.netPnl ?? source.net_pnl ?? source.net_profit);

  // The server already sent a net value: use it.
  if (netProfit !== undefined) {
    return netProfit;
  }

  // Otherwise add profit, swap, commission and fee (missing values count as 0).
  return (
    toFiniteNumber(position.profit) +
    toFiniteNumber(position.swap) +
    toFiniteNumber(position.commission) +
    toFiniteNumber(source.fee)
  );
}

// Close price; if it is 0 or missing, the last known price; then the open price.
function resolveClosedPositionClosePrice(position: ClosedPosition): number {
  return (
    toFiniteNumber(position.price_close) ||
    toFiniteNumber(position.price_current) ||
    toFiniteNumber(position.price_open)
  );
}

// Close time; if missing, the last update time; if missing too, the open time. Servers have used
// many field names, so each group lists several.
function resolveClosedPositionCloseTime(position: ClosedPosition): number | string | undefined {
  return (
    pickClosedPositionTimestamp(position, ['time_close', 'timeClose', 'close_time', 'closeTime', 'time_done', 'timeDone', 'closed_at', 'time']) ??
    pickClosedPositionTimestamp(position, ['time_update', 'timeUpdate', 'updated_at']) ??
    pickClosedPositionTimestamp(position, ['time_create', 'timeCreate', 'open_time', 'openTime', 'time_open', 'timeOpen', 'created_at'])
  );
}

// The ticket number shown as "#...".
function resolveClosedPositionTicket(position: ClosedPosition, index: number): string {
  const source = position as unknown as Record<string, unknown>;

  // Try the ticket, position ticket, order ticket and id fields in order.
  const ticket =
    source.ticket ??
    source.position_ticket ??
    source.order_ticket ??
    source.id;

  // Found one: use it.
  if (ticket !== undefined && ticket !== null && String(ticket).trim() !== '') {
    return String(ticket).trim();
  }

  // No ticket: use the close time as the number, or the row position as a last choice.
  // No ticket field on the record — fall back to a numeric handle so the UI
  // shows e.g. `#1776852277` instead of `#EURUSD-1776852277`. We prefer the
  // close time (always available, broker-issued, monotonically increasing)
  // and only use the row index as a last resort.
  const closeTime = resolveClosedPositionCloseTime(position);
  if (closeTime) {
    return String(closeTime);
  }

  return String(index + 1);
}

// One row of the closed-trades list: ticket, symbol, side, size and net P/L on top; open and close
// price and close time below.
function ClosedTradePnlRow({ position, index, isLast, isDark, styles, T, t }: ClosedTradePnlRowProps) {
  // Work out the values to show; P/L is green when zero or more, red when negative.
  const openPrice = toFiniteNumber(position.price_open);
  const closePrice = resolveClosedPositionClosePrice(position);
  const closeTime = resolveClosedPositionCloseTime(position);
  const ticket = resolveClosedPositionTicket(position, index);
  const pnlColor = position.netPnl >= 0 ? T.up : T.down;

  return (
    // Row frame, with a thin divider line under every row except the last.
    <View
      style={[
        styles.closedTradeRow,
        !isLast && styles.closedTradeRowDivider,
        !isLast && { borderBottomColor: T.borderSubtle },
      ]}
    >
      {/* Small ticket number in the top-left corner. */}
      <Text style={[styles.closedTradeCornerId, { color: T.textDimmed }]}>#{ticket}</Text>

      {/* Top line: symbol, side badge and size on the left, net P/L on the right. */}
      <View style={styles.closedTradeTop}>
        <View style={styles.closedTradeLeft}>
          <Text style={[styles.closedTradeSymbol, { color: T.text }]}>{fmt.symbol(position.symbol)}</Text>

          {/* Side badge; the text is colored like the buy or sell buttons. */}
          <View
            style={[
              styles.closedTradeSideBadge,
              { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : T.glass1 },
            ]}
          >
            <Text
              style={[
                styles.closedTradeSide,
                { color: position.side === 'buy' ? T.trading.buy.hover : T.trading.sell.hover },
              ]}
            >
              {position.side}
            </Text>
          </View>

          {/* Size in lots with two decimals. */}
          <Text style={[styles.closedTradeVolume, { color: T.textMuted }]}>
            {position.volume.toFixed(2)}
          </Text>
        </View>

        {/* Net P/L with a plus or minus sign. */}
        <Text style={[styles.closedTradePnl, { color: pnlColor }]}>{fmt.pnl(position.netPnl)}</Text>
      </View>

      {/* Second line: "open price - close price" and the close time in broker time ("--" if
          unknown). */}
      <View style={styles.closedTradeMetaRow}>
        <Text style={[styles.closedTradePrice, { color: T.textSub }]}>
          {formatBackendPrice(openPrice)} - {formatBackendPrice(closePrice)}
        </Text>
        <Text style={[styles.closedTradeTime, { color: T.textMuted }]}>
          {closeTime ? formatBrokerTime(closeTime) : '--'}
        </Text>
      </View>
    </View>
  );
}

// Makes sure a trade for the "Top Movers" card has a number P/L, a number size and a side of buy
// or sell (anything that is not "sell" counts as buy).
function normalizeLeaderboardPosition<T extends { netPnl?: unknown; volume?: unknown; side?: unknown }>(
  position: T,
): T & { netPnl: number; volume: number; side: 'buy' | 'sell' } {
  return {
    ...position,
    netPnl: toFiniteNumber(position.netPnl),
    volume: toFiniteNumber(position.volume),
    side: String(position.side).toLowerCase() === 'sell' ? 'sell' : 'buy',
  };
}

// Turns a raw closed trade into a clean one: net P/L, size as a number, side as buy or sell.
function normalizeClosedHistoryPosition(position: ClosedPosition): ClosedHistoryPosition {
  return {
    ...position,
    netPnl: resolveClosedPositionNetPnl(position),
    volume: toFiniteNumber(position.volume),
    side: String(position.side).toLowerCase() === 'sell' ? 'sell' : 'buy',
  };
}

// The list shows 8 rows at first and adds 8 more each time the user scrolls within 600 points of
// the bottom (see the note above).
// Render closed-trade rows in batches: only the first window paints on open,
// and more rows are appended as the user scrolls near the bottom. This keeps a
// long history from rendering every row up-front (which is what made the screen
// slow to open / scroll).
const CLOSED_PNL_INITIAL_VISIBLE_ROWS = 8;
const CLOSED_PNL_ROW_BATCH = 8;
const CLOSED_PNL_LOAD_MORE_THRESHOLD_PX = 600;

/**
 * The Closed Trade Net P/L screen (see the file header for what it shows).
 */
export function HistoryNetProfitLossScreen() {
  // Theme, the saved History date filter, colors, translations and safe-area sizes (space used by
  // the notch and system bars).
  const isDark = useIsDarkTheme();
  const historyRange = useUserPreferences((state) => state.historyRange);
  const historyFromMs = useUserPreferences((state) => state.historyFromMs);
  const historyToMs = useUserPreferences((state) => state.historyToMs);
  const T = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  // Build the styles for the current colors. useMemo remembers a calculated value and only
  // recalculates it when the listed inputs change.
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  // The trading account number, the live balance and the account summary from the server.
  const accountLogin = useResolvedTradingLogin();
  const liveBalance = useLiveAccountState((state) => state.balance);
  const { data: accountSummary } = useAccountSummary(
    accountLogin !== undefined ? String(accountLogin) : undefined,
    { enabled: accountLogin !== undefined },
  );

  // Balance to show: the live balance when it is a real non-zero number, otherwise the server
  // summary's balance, otherwise 0.
  const balance = (typeof liveBalance === 'number' && Number.isFinite(liveBalance) && liveBalance !== 0
    ? liveBalance
    : accountSummary?.balance) || 0;

  // Whether the closed-trades list may be drawn yet. The helper can wait until the screen has
  // opened; with a delay of 0, as here, it reports "ready" straight away.
  // Defer the heavy closed-trade row list past the navigation transition so the
  // screen opens instantly (header + summary cards paint first; the full row
  // list — which renders every closed trade synchronously — fills in ~2 frames
  // later instead of blocking the screen-open animation).
  const heavyContentReady = useDeferredRouteContentReady(0);

  // How many rows of the closed-trades list are drawn. useState is a value the screen remembers;
  // changing it redraws the screen.
  const [visibleRowCount, setVisibleRowCount] = useState(CLOSED_PNL_INITIAL_VISIBLE_ROWS);

  // Today's date as text, so presets such as "Today" move to the new day after midnight.
  const historyDayKey = new Date().toDateString();

  // The real start and end of the chosen period, in milliseconds.
  const { fromMs: effectiveHistoryFromMs, toMs: effectiveHistoryToMs } = useMemo(
    () => resolveEffectiveHistoryDateRange(historyRange, historyFromMs, historyToMs),
    [historyDayKey, historyRange, historyFromMs, historyToMs],
  );

  // Load closed positions for the period (the server wants seconds, so milliseconds are divided by
  // 1000).
  // Contract 6.4: closed history is paged by from/to time windows.
  const { data: rawPositionHistory = [], isPending: positionsPending, isError: positionsError, refetch: refetchPositions } = usePositionHistoryQuery(accountLogin, {
    from: effectiveHistoryFromMs != null ? Math.floor(effectiveHistoryFromMs / 1000) : undefined,
    to: effectiveHistoryToMs != null ? Math.floor(effectiveHistoryToMs / 1000) : undefined,
  });

  // Load the deals. "historyComplete" is false when the server could not send all of them.
  const { data: rawDeals = [], isPending: dealsPending, isError: dealsError, refetch: refetchDeals, historyComplete } = useAccountDealsQuery({ login: accountLogin });

  // Closed trades rebuilt from deals.
  // Mirror HistoryScreen's closed-position pipeline: the history endpoint can
  // lag behind freshly-closed trades (especially on demo brokers), so closed
  // positions are also rebuilt from the deals stream and merged. Without this
  // the full-screen Net P/L view shows zero while the History pill shows the
  // real value.
  const derivedClosedPositions = useMemo(
    () => deriveClosedPositionsFromDeals(rawDeals),
    [rawDeals],
  );

  // Join them with the server's closed positions, without duplicates (server rows win).
  const mergedClosedPositions = useMemo(
    () => mergeClosedPositionSources(rawPositionHistory, derivedClosedPositions),
    [rawPositionHistory, derivedClosedPositions],
  );

  // Keep only closed trades inside the chosen period.
  const positionHistory = useMemo(
    () => filterClosedRecordsByDateRange(mergedClosedPositions, effectiveHistoryFromMs, effectiveHistoryToMs),
    [mergedClosedPositions, effectiveHistoryFromMs, effectiveHistoryToMs],
  );

  // Clean values (net P/L, size, side) for every closed trade.
  const closedPositions = useMemo(
    () => positionHistory.map(normalizeClosedHistoryPosition),
    [positionHistory],
  );

  // Runs while the user scrolls. When the bottom is near, draw the next batch of rows. useCallback
  // keeps the same function between redraws.
  const handleClosedRowsScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;

      // How far the visible area is from the end of the content.
      const distanceFromBottom =
        contentSize.height - (contentOffset.y + layoutMeasurement.height);

      // Close to the bottom: show more rows, but never more than there are trades.
      if (distanceFromBottom <= CLOSED_PNL_LOAD_MORE_THRESHOLD_PX) {
        setVisibleRowCount((current) =>
          current >= closedPositions.length
            ? current
            : Math.min(closedPositions.length, current + CLOSED_PNL_ROW_BATCH),
        );
      }
    },
    [closedPositions.length],
  );

  // Total net P/L and total size (lots) of all closed trades.
  const netProfit = useMemo(
    () => closedPositions.reduce((sum, position) => sum + position.netPnl, 0),
    [closedPositions],
  );

  const totalVolume = useMemo(
    () => closedPositions.reduce((sum, position) => sum + position.volume, 0),
    [closedPositions],
  );

  // Split the trades into winners (above 0), losers (below 0) and break-even (exactly 0).
  const profitable = useMemo(
    () => closedPositions.filter((position) => position.netPnl > 0),
    [closedPositions],
  );

  const losing = useMemo(
    () => closedPositions.filter((position) => position.netPnl < 0),
    [closedPositions],
  );

  const breakevenCount = useMemo(
    () => closedPositions.filter((position) => position.netPnl === 0).length,
    [closedPositions],
  );

  // Number of buy trades and sell trades.
  const buyCount = useMemo(
    () => closedPositions.filter((position) => position.side === 'buy').length,
    [closedPositions],
  );

  const sellCount = useMemo(
    () => closedPositions.filter((position) => position.side === 'sell').length,
    [closedPositions],
  );

  // Sum of all winning trades and sum of all losing trades.
  const grossProfit = useMemo(
    () => profitable.reduce((sum, position) => sum + position.netPnl, 0),
    [profitable],
  );

  const grossLoss = useMemo(
    () => losing.reduce((sum, position) => sum + position.netPnl, 0),
    [losing],
  );

  // The single best trade (highest P/L), or null when there are no winners.
  const topWinner = useMemo(
    () =>
      [...profitable]
        .map(normalizeLeaderboardPosition)
        .sort((left, right) => right.netPnl - left.netPnl)[0] ?? null,
    [profitable],
  );

  // The single worst trade (lowest P/L), or null when there are no losers.
  const topLoser = useMemo(
    () =>
      [...losing]
        .map(normalizeLeaderboardPosition)
        .sort((left, right) => left.netPnl - right.netPnl)[0] ?? null,
    [losing],
  );

  // All closed trades, newest close time first, for the list at the bottom.
  const closedTradePnlRows = useMemo(
    () =>
      [...closedPositions].sort(
        (left, right) =>
          resolveTimestampSortMs(resolveClosedPositionCloseTime(right)) -
          resolveTimestampSortMs(resolveClosedPositionCloseTime(left)),
      ),
    [closedPositions],
  );

  // Totals for the snapshot card: swap, commission, closed P/L and the deposit (real deposit rows
  // when the deals have them, otherwise an estimate).
  const { closedSwap, closedCommission, totalClosedPnl, deposit } = useMemo(
    () => calculateHistoryMoneySummary({
      closedPositions: positionHistory,
      deals: rawDeals,
      balance,
    }),
    [positionHistory, rawDeals, balance],
  );

  // Translated name of the chosen period.
  const historyRangeLabel = t(historyRange);

  // Still loading while either list is loading.
  const historyLoading = positionsPending || dealsPending;

  // Message to show: an error if a list failed, a warning if the deals are incomplete, else none.
  const historyNotice = positionsError || dealsError ? t('Could not refresh history. Please retry.') : historyComplete === false ? t('History is incomplete. Some records and totals may be missing.') : null;

  // Screen background color.
  const screenBg = isDark ? '#121212' : T.bg;

  return (
    // The whole screen. The first empty box fills the space under the status bar.
    <View style={[styles.root, { backgroundColor: screenBg }]}>
      <View style={{ height: insets.top, backgroundColor: screenBg }} />

      {/* Top bar with a thin line under it. */}
      <View
        style={[
          styles.customHeader,
          { borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : T.borderSubtle },
          Platform.OS === 'ios' && {
            paddingLeft: 12 + insets.left,
            paddingRight: 12 + insets.right,
          },
        ]}
      >
        {/* Back arrow: goes back, or to the History tab if there is nothing to go back to. It
            reacts on the first touch and has a larger tap area. */}
        <Pressable
          onPress={() => safeRouterBack(router, '/(tabs)/history')}
          activateOnPressIn
          hitSlop={16}
          style={styles.headerBtn}
        >
          <Ionicons name="arrow-back" size={24} color={T.text} />
        </Pressable>

        {/* Centered title; it shrinks a little if it does not fit. */}
        <View style={styles.headerTitleWrap} pointerEvents="none">
          <Text
            style={[styles.headerTitle, { color: T.text }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
          >
            {t('Closed Trade Net P/L')}
          </Text>
        </View>

        {/* Empty box the size of the back button, so the title stays centered. */}
        <View style={styles.headerBtn} />
      </View>

      {/* Scrolling content. Scroll events are sent about every frame so new rows load in time. */}
      <ScrollView
        canCancelContentTouches={Platform.OS === 'ios'}
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg },
          Platform.OS === 'ios' && {
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
        keyboardShouldPersistTaps='always'
        showsVerticalScrollIndicator={false}
        onScroll={handleClosedRowsScroll}
        scrollEventThrottle={16}
      >
        {/* Loading spinner and text, or the error/incomplete message with a Retry button that
            reloads both lists. Screen readers announce changes here. */}
        {historyLoading || historyNotice ? (
          <View style={{ paddingVertical: 12, gap: 8 }} accessibilityLiveRegion="polite">
            {historyLoading ? <ActivityIndicator color={T.accent} /> : null}
            <Text style={{ color: T.textSub }}>{historyLoading ? t('Loading history...') : historyNotice}</Text>
            {historyNotice ? <Pressable accessibilityRole="button" accessibilityLabel={t('Retry')} onPress={() => { void refetchPositions(); void refetchDeals(); }}><Text style={{ color: T.accent }}>{t('Retry')}</Text></Pressable> : null}
          </View>
        ) : null}

        {/* The large net P/L card. */}
        <View style={styles.heroWrap}>
          {/* Card background: a soft diagonal color fade, darker in dark mode. */}
          <LinearGradient
            colors={isDark ? ['#101827', '#0E141F', '#0A0F18'] : ['#F8FBFF', '#FFFFFF', '#F3F7FC']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.heroCard}
          >
            {/* Card top: small title and "Net P/L" heading on the left, a "Closed" badge on the
                right. */}
            <View style={styles.heroTop}>
              <View style={styles.heroHeader}>
                <Text style={[styles.heroEyebrow, { color: T.textMuted }]}>{t('Closed Trade History')}</Text>
                <Text
                  style={[styles.heroTitle, { color: T.text }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.9}
                >
                  {t('Net P/L')}
                </Text>
              </View>

              {/* "Closed" badge with an up or down trend arrow, matching the sign of the result. */}
              <View style={[styles.heroBadge, { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)' }]}>
                <Ionicons
                  name={netProfit >= 0 ? 'trending-up' : 'trending-down'}
                  size={14}
                  color={netProfit >= 0 ? T.up : T.down}
                />
                <Text style={[styles.heroBadgeText, { color: T.textMuted }]}>{t('Closed')}</Text>
              </View>
            </View>

            {/* The big net P/L number, green when zero or more, red when negative. */}
            <Text style={[styles.heroValue, { color: netProfit >= 0 ? T.up : T.down }]}>
              {fmt.pnl(netProfit)}
            </Text>

            {/* Short explanation under the number. */}
            <Text style={[styles.heroSubtext, { color: T.textSub }]}>
              {t('Net closed result for the selected History range.')}
            </Text>

            {/* Three chips: number of trades, total lots and the chosen range. */}
            <View style={styles.heroChips}>
              {/* Chip: number of closed trades. */}
              <View style={[styles.heroChip, { backgroundColor: T.glass1, borderColor: T.border }]}>
                <Text style={[styles.heroChipValue, { color: T.text }]}>{closedPositions.length}</Text>
                <Text style={[styles.heroChipLabel, { color: T.textMuted }]}>{t('Trades')}</Text>
              </View>

              {/* Chip: total size in lots. */}
              <View style={[styles.heroChip, { backgroundColor: T.glass1, borderColor: T.border }]}>
                <Text style={[styles.heroChipValue, { color: T.text }]}>{totalVolume.toFixed(2)}</Text>
                <Text style={[styles.heroChipLabel, { color: T.textMuted }]}>{t('Lots')}</Text>
              </View>

              {/* Chip: the chosen date range, on one line. */}
              <View style={[styles.heroChip, { backgroundColor: T.glass1, borderColor: T.border }]}>
                <Text style={[styles.heroChipValue, { color: T.text }]} numberOfLines={1}>{historyRangeLabel}</Text>
                <Text style={[styles.heroChipLabel, { color: T.textMuted }]}>{t('Range')}</Text>
              </View>
            </View>
          </LinearGradient>
        </View>

        {/* "Top Movers" card. */}
        <View style={[styles.card, { backgroundColor: isDark ? T.glass2 : T.glass2, borderColor: T.border }]}>
          <Text style={[styles.sectionTitle, { color: T.text }]}>{t('Top Movers')}</Text>

          {/* Best trade: green up arrow, symbol, side, size, ticket and its profit. A divider is
              drawn under it only when a worst trade follows. */}
          {topWinner ? (
            <View style={[styles.leaderRow, topLoser ? styles.leaderRowDivider : null, { borderBottomColor: T.borderSubtle }]}>
              <View style={styles.leaderLeft}>
                {/* Round green circle with an up arrow. */}
                <View style={[styles.leaderIcon, { backgroundColor: 'rgba(34,197,94,0.14)' }]}>
                  <Ionicons name="arrow-up" size={14} color={T.up} />
                </View>
                <View>
                  <Text style={[styles.leaderSymbol, { color: T.text }]}>{fmt.symbol(topWinner.symbol)}</Text>
                  <Text style={[styles.leaderMeta, { color: T.textMuted }]}>
                    {t(topWinner.side.toUpperCase())} | {topWinner.volume.toFixed(2)} {t('lots')}
                  </Text>
                  <Text style={[styles.leaderTicket, { color: T.textDimmed }]}>#{resolveClosedPositionTicket(topWinner, 0)}</Text>
                </View>
              </View>
              <Text style={[styles.leaderPnl, { color: T.up }]}>{fmt.pnl(topWinner.netPnl)}</Text>
            </View>
          ) : null}

          {/* Worst trade: red down arrow, symbol, side, size, ticket and its loss. */}
          {topLoser ? (
            <View style={styles.leaderRow}>
              <View style={styles.leaderLeft}>
                {/* Round red circle with a down arrow. */}
                <View style={[styles.leaderIcon, { backgroundColor: 'rgba(239,68,68,0.14)' }]}>
                  <Ionicons name="arrow-down" size={14} color={T.down} />
                </View>
                <View>
                  <Text style={[styles.leaderSymbol, { color: T.text }]}>{fmt.symbol(topLoser.symbol)}</Text>
                  <Text style={[styles.leaderMeta, { color: T.textMuted }]}>
                    {t(topLoser.side.toUpperCase())} | {topLoser.volume.toFixed(2)} {t('lots')}
                  </Text>
                  <Text style={[styles.leaderTicket, { color: T.textDimmed }]}>#{resolveClosedPositionTicket(topLoser, 0)}</Text>
                </View>
              </View>
              <Text style={[styles.leaderPnl, { color: T.down }]}>{fmt.pnl(topLoser.netPnl)}</Text>
            </View>
          ) : null}

          {/* No winners and no losers yet: show a short message instead. */}
          {!topWinner && !topLoser ? (
            <Text style={[styles.emptyText, { color: T.textMuted }]}>{t('No position contributors available yet.')}</Text>
          ) : null}
        </View>

        {/* "History Snapshot" card: balance, estimated deposit, closed P/L, swap, commission and
            range. */}
        <View style={[styles.card, { backgroundColor: isDark ? T.glass2 : T.glass2, borderColor: T.border }]}>
          <Text style={[styles.sectionTitle, { color: T.text }]}>{t('History Snapshot')}</Text>
          <SnapshotRow label={t('Balance')} value={fmt.decimal(balance)} styles={styles} T={T} />
          <SnapshotRow label={t('Estimated Deposit')} value={fmt.decimal(deposit)} border styles={styles} T={T} />
          <SnapshotRow label={t('Closed P/L')} value={fmt.pnl(totalClosedPnl)} border color={totalClosedPnl >= 0 ? T.up : T.down} styles={styles} T={T} />
          <SnapshotRow label={t('Swap')} value={fmt.pnl(closedSwap)} border color={closedSwap >= 0 ? T.up : T.down} styles={styles} T={T} />

          {/* Commission is a cost, so zero or negative is shown in red. */}
          <SnapshotRow label={t('Commission')} value={fmt.pnl(closedCommission)} border color={closedCommission <= 0 ? T.down : T.up} styles={styles} T={T} />
          <SnapshotRow label={t('Range')} value={historyRangeLabel} border styles={styles} T={T} />
        </View>

        {/* Grid of four small stat cards: winners (with their total), losers (with their total),
            buy trades (with total lots) and sell trades (with the break-even count). */}
        <View style={styles.statsGrid}>
          <StatCard label={t('Profitable')} value={String(profitable.length)} hint={fmt.pnl(grossProfit)} color={T.up} styles={styles} T={T} />
          <StatCard label={t('Losing')} value={String(losing.length)} hint={fmt.pnl(grossLoss)} color={T.down} styles={styles} T={T} />
          <StatCard label={t('Buy Trades')} value={String(buyCount)} hint={`${totalVolume.toFixed(2)} ${t('lots total')}`} color={T.text} styles={styles} T={T} />
          <StatCard label={t('Sell Trades')} value={String(sellCount)} hint={`${breakevenCount} ${t('break-even')}`} color={T.text} styles={styles} T={T} />
        </View>

        {/* "Contribution" card: how the result splits into winners and losers, next to the closed
            P/L from the history totals. */}
        <View style={[styles.card, { backgroundColor: isDark ? T.glass2 : T.glass2, borderColor: T.border }]}>
          <Text style={[styles.sectionTitle, { color: T.text }]}>{t('Contribution')}</Text>
          <SnapshotRow label={t('Net Closed P/L')} value={fmt.pnl(netProfit)} color={netProfit >= 0 ? T.up : T.down} styles={styles} T={T} />
          <SnapshotRow label={t('Gross Winners')} value={fmt.pnl(grossProfit)} border color={grossProfit >= 0 ? T.up : T.down} styles={styles} T={T} />
          <SnapshotRow label={t('Gross Losers')} value={fmt.pnl(grossLoss)} border color={grossLoss >= 0 ? T.up : T.down} styles={styles} T={T} />
          <SnapshotRow label={t('Closed History P/L')} value={fmt.pnl(totalClosedPnl)} border color={totalClosedPnl >= 0 ? T.up : T.down} styles={styles} T={T} />
        </View>

        {/* Closed trades card. */}
        <View style={[styles.card, { backgroundColor: isDark ? T.glass2 : T.glass2, borderColor: T.border }]}>
          {/* Number of trades, on the right. */}
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.sectionCount, { color: T.textMuted }]}>
              {closedTradePnlRows.length} {t('trades')}
            </Text>
          </View>

          {/* There are closed trades. */}
          {closedTradePnlRows.length > 0 ? (
            // List ready: draw only the first rows (more are added while scrolling).
            heavyContentReady ? (
              closedTradePnlRows.slice(0, visibleRowCount).map((position, index) => (
                // One row. The key joins the ticket and the position so it is always unique.
                <ClosedTradePnlRow
                  key={`${resolveClosedPositionTicket(position, index)}-${index}`}
                  position={position}
                  index={index}

                  // The last drawn row has no divider under it.
                  isLast={index === Math.min(visibleRowCount, closedTradePnlRows.length) - 1}
                  isDark={isDark}
                  styles={styles}
                  T={T}
                  t={t}
                />
              ))
            ) : (
              // Empty space kept for the list until it may be drawn.
              // Placeholder reserving space while the row list mounts a frame
              // after the screen-open transition, so the open feels instant.
              <View style={{ minHeight: 160 }} />
            )

          // No closed trades in this period: show a short message.
          ) : (
            <Text style={[styles.emptyText, { color: T.textMuted }]}>{t('No closed trade P/L available yet.')}</Text>
          )}
        </View>

      </ScrollView>
    </View>
  );
}

// Builds all styles of this screen for the current colors.
const makeStyles = (T: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    // The whole screen fills the available space.
    root: {
      flex: 1,
    },

    // Top bar: row layout with a thin line under it, the back button box and the centered title.
    customHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      height: 48,
      paddingHorizontal: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },

    // Box for the back button (and the empty box on the right that balances it).
    headerBtn: {
      width: 40,
      height: 48,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Title area and title text.
    headerTitleWrap: {
      flex: 1,
      paddingHorizontal: 8,
    },

    headerTitle: {
      textAlign: 'center',
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.2,
    },

    // Scroll area and its content.
    scrollView: {
      flex: 1,
    },

    scrollContent: {
      flexGrow: 1,
    },

    // The large net P/L card: outer spacing, rounded frame, top row, title texts and the badge.
    heroWrap: {
      marginHorizontal: spacing.sm,
      marginTop: spacing.sm,
    },

    // The rounded card with the gradient background.
    heroCard: {
      borderRadius: 22,
      padding: 14,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.06)' : T.border,
      overflow: 'hidden',
    },

    // Top row of the card, and the left side with the small title and the heading.
    heroTop: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 12,
    },

    heroHeader: {
      flex: 1,
      paddingRight: 12,
    },

    heroEyebrow: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
    },

    heroTitle: {
      marginTop: 2,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    // The rounded "Closed" badge in the top-right corner and its text.
    heroBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 5,
      alignSelf: 'flex-start',
      flexShrink: 0,
    },

    heroBadgeText: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
      textTransform: 'uppercase',
    },

    // The big result number. "tabular-nums" gives all digits the same width.
    heroValue: {
      marginTop: 12,
      fontSize: FONT_SIZE.display,
      lineHeight: 38,
      fontWeight: FONT_WEIGHT.bold,
      letterSpacing: 0,
      fontVariant: ['tabular-nums'],
    },

    // The short explanation and the three chips (value and label).
    heroSubtext: {
      marginTop: 4,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      lineHeight: 16,
    },

    // The row of three chips and one chip box.
    heroChips: {
      flexDirection: 'row',
      gap: 6,
      marginTop: 12,
    },

    heroChip: {
      flex: 1,
      minHeight: 56,
      borderRadius: 14,
      borderWidth: 1,
      paddingHorizontal: 9,
      paddingVertical: 8,
      justifyContent: 'center',
    },

    // Chip value and chip label texts.
    heroChipValue: {
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
      fontVariant: ['tabular-nums'],
    },

    heroChipLabel: {
      marginTop: 3,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
    },

    // Shared frame for the white/dark cards and their section titles.
    card: {
      marginHorizontal: spacing.sm,
      marginTop: spacing.sm,
      borderRadius: 16,
      borderWidth: 1,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },

    sectionTitle: {
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
      marginBottom: 4,
    },

    // Header line of the closed-trades card with the trade count.
    sectionHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      marginBottom: 4,
      gap: 12,
    },

    sectionCount: {
      flexShrink: 0,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
    },

    // "Label ... value" lines and the thin line between them.
    snapshotRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 10,
    },

    snapshotRowBorder: {
      borderTopWidth: 1,
    },

    // Label on the left (takes the free space) and value on the right.
    snapshotLabel: {
      flex: 1,
      paddingRight: 12,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
    },

    snapshotValue: {
      flexShrink: 0,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      textAlign: 'right',
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
    },

    // The grid of four stat cards (two per row) and their texts.
    statsGrid: {
      marginHorizontal: spacing.sm,
      marginTop: spacing.sm,
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },

    // One stat card, almost half the width so two fit on a row.
    statCard: {
      width: '49%',
      minHeight: 88,
      borderRadius: 14,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 9,
      justifyContent: 'space-between',
    },

    // Stat card label, big value and hint texts.
    statLabel: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
    },

    statValue: {
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
      fontVariant: ['tabular-nums'],
    },

    statHint: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      lineHeight: 15,
    },

    // One row of the closed-trades list: frame, divider, top line, symbol, side badge, size and
    // P/L.
    closedTradeRow: {
      paddingTop: 18,
      paddingBottom: 10,
      position: 'relative',
    },

    closedTradeRowDivider: {
      borderBottomWidth: 1,
    },

    // Top line of a row and its left side (symbol, side badge and size).
    closedTradeTop: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 10,
    },

    closedTradeLeft: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },

    // Symbol text, side badge, side text and size text.
    closedTradeSymbol: {
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0,
      textTransform: 'uppercase',
    },

    closedTradeSideBadge: {
      borderRadius: 3,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },

    closedTradeSide: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
      textTransform: 'lowercase',
    },

    closedTradeVolume: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },

    // P/L text, kept at least 84 points wide so the numbers line up.
    closedTradePnl: {
      flexShrink: 0,
      minWidth: 84,
      textAlign: 'right',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0,
      fontVariant: ['tabular-nums'],
    },

    // Second line of a closed-trade row: prices, close time and the corner ticket number.
    closedTradeMetaRow: {
      marginTop: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },

    closedTradePrice: {
      flex: 1,
      minWidth: 0,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },

    // Close time on the right.
    closedTradeTime: {
      flexShrink: 0,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      textAlign: 'right',
      fontVariant: ['tabular-nums'],
    },

    // Small ticket number placed in the top-left corner of the row.
    closedTradeCornerId: {
      position: 'absolute',
      top: 4,
      left: 0,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      fontVariant: ['tabular-nums'],
    },

    // Rows of the "Top Movers" card: layout, round arrow icon, symbol, details, ticket and P/L.
    leaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 10,
    },

    leaderRowDivider: {
      borderBottomWidth: 1,
    },

    // Left side of a "Top Movers" row and the round arrow icon.
    leaderLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      flex: 1,
    },

    leaderIcon: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Symbol, details line and ticket texts.
    leaderSymbol: {
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0,
      textTransform: 'uppercase',
    },

    leaderMeta: {
      marginTop: 1,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
    },

    leaderTicket: {
      marginTop: 2,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      fontVariant: ['tabular-nums'],
    },

    // P/L amount on the right of a "Top Movers" row.
    leaderPnl: {
      flexShrink: 0,
      paddingLeft: 8,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.semibold,
      textAlign: 'right',
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
    },

    // Small grey text for "nothing to show yet" messages.
    emptyText: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      paddingVertical: 6,
    },
  });
