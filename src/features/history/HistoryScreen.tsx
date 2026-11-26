// =============================================================================
// FILE: HistoryScreen.tsx
//
// What this file does:
// The History tab: the list of the user's past trading activity for the chosen period.
//
// What the user sees and can do (top to bottom):
// - "Account Summary" with the balance. Tapping it opens or closes a details grid: account id,
//   symbol, deposit, closed P/L, swap, commission and the date range (tap the range to change it).
// - A controls card: a Sort button, four tabs (Orders, Positions, Deals, Deals & Orders) and a
//   clock button that opens the date filter. Under them, small "pills": Range, Win Rate (or Filled
//   for orders), number of Trades and Net P/L (tap Net P/L on Positions for a detailed P/L
//   screen).
// - "Trade Records": one card per record. Closed positions show symbol, side, size, open and close
//   price, close time and final profit. Orders and deals show their own details and status.
//
// Trading words: a position is a trade; a closed position is a finished trade. An order is an
// instruction sent to the MT5 trading server. A deal is one executed buy or sell. P/L means
// profit/loss. Swap is the overnight fee or credit; commission and fee are broker charges.
//
// Where the data comes from: three server lists (closed positions, deals and orders) loaded with
// TanStack Query, plus trades the app closed a moment ago. Closed trades are also rebuilt from
// deals because some brokers fill the closed-positions list late (see derivedClosedPositions).
// Everything is then cut to the chosen date range (historyDateRange) and the money totals come
// from historyMoney.
//
// Speed tricks: the tab stays alive in the background when the user leaves it. While hidden it
// stops listening to data, renders fewer rows and follows theme changes later, so other tabs stay
// fast. The sort sheet and the filter layer are prepared in advance so they open at once.
//
// Main pieces, in order: types and constants, small value readers, functions that turn server
// records into list rows, the screen itself, the row cards, the metric pill, sorting, and styles.
// =============================================================================

// Imports: icons, navigation, React tools, screen parts, app state stores, server data queries,
// the history helpers in this folder, theme colors and formatting helpers.
/**
 * Historical trade record timeline (aka 'History' tab).
 * 
 * Displays closed positions, executed orders, and balance operations spanning 
 * user-defined time periods (e.g. Last Month, Last 6 Months).
 * Calculates and visualizes realized PL, Swaps, Commission, and Net Balance evolution.
 */
import { Ionicons } from '@expo/vector-icons';
import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import { useIsFocused } from '@react-navigation/native';
import { router } from 'expo-router';
import { memo, startTransition, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, StyleSheet, Text, View } from 'react-native';
import { Screen } from '../../ui/components/Screen';
import { AppHeader } from '../../ui/components/AppHeader';
import { FastPressable } from '../../ui/components/FastPressable';
import { useUserPreferences } from '../../state/userPreferences';
import { useActiveOrDeferredThemeMode, useIsDarkTheme } from '../../state/themeMode';
import { useUIState } from '../../state/uiState';
import { useResolvedTradingLogin } from '../../state/tradingLogin';
import { AccountPageGate } from '../auth/AccountPageGate';
import { usePositionHistoryQuery } from '../../query/positions';
import { useAccountDealsQuery } from '../../query/deals';
import { useOrdersByLoginQuery } from '../../query/orders';
import { useAccountSummary } from '../../query/account';
import { useLiveAccountState } from '../../state/liveAccountState';
import { usePositionsState } from '../../state/positionsState';
import { Deal } from '../../api/deals';
import { useDeferredActiveFlag } from '../../hooks/useDeferredActiveFlag';
import { useAppForeground } from '../../hooks/useAppForeground';
import { useNextFrameValue } from '../../hooks/useNextFrameValue';
import { LoginOrder } from '../../api/orders';
import { ClosedPosition } from '../../api/positions';
import { filterClosedRecordsByDateRange, filterOrderRecordsByDateRange, resolveEffectiveHistoryDateRange } from './historyDateRange';
import { deriveClosedPositionsFromDeals, mergeClosedPositionSources } from './derivedClosedPositions';
import { keyHistoryRows } from './historyRowKeys';
import {
  calculateHistoryMoneySummary,
  resolveClosedPositionNetProfit,
  resolveDealBalanceOperation,
} from './historyMoney';
import { spacing , FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/index';
import { useTheme } from '../../ui/theme/useTheme';
import { GDark, GLight, ThemeColors } from '../../ui/theme/glass';
import { fmt } from '../../utils/format';
import { formatBackendPrice } from '../../utils/backendPrice';
import { formatBrokerTime } from '../../utils/brokerTime';
import { useTranslation } from '../../i18n/useTranslation';
import { useShallow } from 'zustand/shallow';
import { runImmediateAction } from '../../utils/actionLatency';
import { calculateWinRatePercentFromPnl } from '../../utils/winRate';
import { showHistoryFilterHost } from './historyFilterHostController';
import { useResponsiveLayout } from '../../ui/layout/useResponsiveLayout';
import { shouldScrollTradingSummary } from '../trade/summaryViewport';
import { useIosScrollPauseHandlers } from '../../utils/iosScrollPauseState';

// The four list tabs, and the sort choices offered in the "Sort By" sheet.
type Tab = 'Positions' | 'Orders' | 'Deals' | 'Deals & Orders';

type SortBy = 'Default' | 'Symbol' | 'Ticket' | 'Type' | 'Volume' | 'Open Time' | 'Close Time' | 'Profit';

// One row of the list, already turned into display text. "line1" holds symbol, side and size;
// "line2" holds the price text; times are ready-made text. "profit" is null for rows that have no
// profit (orders, deposits). The last group of fields is only filled for closed positions, for
// their own card layout.
type HistoryRow = {
  id: string;
  ticketLabel: string;
  line1: string;
  line2: string;
  time: string;
  openTime?: string;
  closeTime?: string;
  status?: string;
  recordKind?: 'closed-position' | 'order' | 'deal';
  profit?: number | null;

  /** Optional note shown beneath the price row (e.g. deal comment from EA or manual entry) */
  note?: string;

  /** Structured fields used by the closed-position card layout (Positions tab). */
  symbolRaw?: string;
  sideRaw?: string;
  volumeNum?: number;
  openPrice?: number;
  closePrice?: number;

  /** Pre-parsed line1 tokens so scrolling row renders avoid repeated regex splits. */
  parsedSymbol?: string;
  parsedSide?: string;
  parsedVolume?: string;
};

// Color mood of a metric pill: green (positive), red (negative) or plain (neutral).
type Tone = 'positive' | 'negative' | 'neutral';

// Tab order on screen, and the order of the sort choices.
const TABS: Tab[] = ['Orders', 'Positions', 'Deals', 'Deals & Orders'];
const SORT_OPTIONS: SortBy[] = ['Default', 'Symbol', 'Ticket', 'Type', 'Volume', 'Open Time', 'Close Time', 'Profit'];

// Shared empty lists. Using the same empty list every time stops calculations below from running
// again just because a new empty list was made.
const EMPTY_CLOSED_POSITIONS: ClosedPosition[] = [];
const EMPTY_DEALS: Deal[] = [];
const EMPTY_ORDERS: LoginOrder[] = [];

// Tells the list which key belongs to each row (keys come from the row key helper).
const historyRowKey = (item: { listKey: string }) => item.listKey;

// How far the details card is pulled up under the balance card (see the note above).
/**
 * The summary details card is the first thing in the FlatList header, so its top
 * edge sits exactly on the list's clip boundary — flush against the pinned balance
 * card. Fractional scroll offsets during a fast fling, and top-edge overscroll
 * (iOS bounce, Android stretch), momentarily pull it clear of that boundary and
 * expose screen background as a hairline seam. The card is pulled up by this much
 * and padded straight back down, so whatever peeks past the clip edge is card
 * background and side borders instead of a gap. Net content height is unchanged.
 */
const SUMMARY_DETAILS_OVERSCROLL_BLEED = 96;

// A small memory of times already turned into text, so long lists do not format the same time
// again and again. It is emptied when it reaches this size so it cannot grow forever.
const MAX_FORMATTED_TIME_CACHE_ENTRIES = 2500;
const formattedBrokerTimeCache = new Map<number | string, string>();

// Turns a time into broker-time text (for example "2024-05-08 14:02:00"). Returns "--" for missing
// or broken times, and never throws.
function safeTimeStr(timestamp?: number | string | Date): string {
  // No time at all.
  if (timestamp === undefined || timestamp === null || timestamp === '') return '--';

  // A broken number (for example "not a number").
  if (typeof timestamp === 'number' && !Number.isFinite(timestamp)) return '--';

  // Already formatted before: reuse the saved text.
  if (typeof timestamp === 'number' || typeof timestamp === 'string') {
    const cached = formattedBrokerTimeCache.get(timestamp);
    if (cached !== undefined) return cached;
  }

  try {
    // Format it, then save the result for next time (empty the memory first when it is full).
    const formatted = formatBrokerTime(timestamp);
    if (typeof timestamp === 'number' || typeof timestamp === 'string') {
      if (formattedBrokerTimeCache.size >= MAX_FORMATTED_TIME_CACHE_ENTRIES) {
        formattedBrokerTimeCache.clear();
      }

      formattedBrokerTimeCache.set(timestamp, formatted);
    }

    return formatted;

    // Formatting failed (bad data): show "--" instead of crashing the screen.
  } catch {
    return '--';
  }
}

// Reads a real number from a number or from number text. Anything else gives undefined.
function toFiniteNumber(value: unknown): number | undefined {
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

// Returns the first real number found under any of the given field names. Servers have used
// different field names, so several are tried in order.
function pickFiniteNumber(source: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = toFiniteNumber(source[key]);
    if (value !== undefined) {
      return value;
    }
  }

  return undefined;
}

// Returns the first non-empty text (or number turned into text) found under the given field names.
function pickTrimmedString(source: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }

    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
  }

  return undefined;
}

// Returns the first usable time found under the given field names: a number when it can be read as
// one, otherwise the text as it is.
function pickHistoryTime(source: Record<string, unknown>, keys: string[]): number | string | undefined {
  for (const key of keys) {
    const value = source[key];
    const numeric = toFiniteNumber(value);
    if (numeric !== undefined) {
      return numeric;
    }

    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }

  return undefined;
}

// Works out "buy" or "sell" for a closed trade from whichever side/type field the server sent.
function resolveClosedPositionSide(source: Record<string, unknown>, fallback?: string): string {
  const side = pickTrimmedString(source, ['side', 'type', 'order_type', 'action', 'cmd']) ?? fallback ?? '';
  const sideLower = side.toLowerCase();

  // Any text containing "sell" (for example "deal_sell") means sell; the same for buy below.
  if (sideLower.includes('sell')) {
    return 'sell';
  }

  if (sideLower.includes('buy')) {
    return 'buy';
  }

  // Neither word found: keep the text as it is (may be empty).
  return sideLower;
}

// Turns one piece of a row id into clean text. Numbers lose their decimals.
function normalizeHistoryIdPart(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(Math.trunc(value));
  }

  return String(value).trim();
}

// Finds the ticket number to show on the card ("#123456"). Tries the ticket, position ticket,
// order ticket and id fields in that order. Returns null when none exists.
function resolveHistoryTicketLabel(source: Record<string, unknown>): string | null {
  const ticketLikeValues = [source.ticket, source.position_ticket, source.order_ticket, source.id];

  for (const value of ticketLikeValues) {
    const numeric = toFiniteNumber(value);
    if (numeric !== undefined) {
      return String(Math.trunc(numeric));
    }

    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }

  return null;
}

// Builds an id for a record that has no ticket number, by joining some of its values with "-".
function buildHistoryFallbackId(source: Record<string, unknown>, parts: unknown[]): string {
  const normalized = parts
    .map(normalizeHistoryIdPart)
    .filter(Boolean);

  // The caller gave usable parts: join them.
  if (normalized.length > 0) {
    return normalized.join('-');
  }

  // Otherwise use symbol, side, times and volume from the record itself.
  const sourceValues = [
    source.symbol,
    source.side,
    source.time_close,
    source.time_done,
    source.time,
    source.time_update,
    source.time_create,
    source.volume,
  ]
    .map(normalizeHistoryIdPart)
    .filter(Boolean);

  // Still nothing: use the word "record".
  return sourceValues.join('-') || 'record';
}

// For a record without a ticket, picks a number to show as "#..." instead of a long joined text.
function pickNumericFallbackTicket(fallbackParts: unknown[]): string | null {
  // The first number of 1 or more is used. This skips lot sizes such as 0.10 and normally lands on
  // the time, which is unique enough.
  // When the broker omits the ticket field we still want `#1776852277`-style
  // numeric handles, not `#EURUSD-sell-1776852277-0.10`. Pick the first
  // numeric part with magnitude >= 1 — that filters out lot sizes (e.g. 0.10)
  // and lands on the timestamp, which is broker-issued and effectively unique.
  for (const part of fallbackParts) {
    const numeric = toFiniteNumber(part);
    if (numeric !== undefined && Math.abs(numeric) >= 1) {
      return String(Math.trunc(numeric));
    }
  }

  return null;
}

// Gives a row its id (used for the list key) and its ticket label (shown on the card). The prefix
// tells the record type apart: "ho" order, "hd" deal, "hp" closed position.
function buildHistoryRowIdentity(prefix: string, source: Record<string, unknown>, fallbackParts: unknown[]) {
  const ticketLabel = resolveHistoryTicketLabel(source);
  const fallbackId = buildHistoryFallbackId(source, fallbackParts);
  const numericFallback = ticketLabel ? null : pickNumericFallbackTicket(fallbackParts);

  // The id always uses the full joined fallback when there is no ticket, so two rows that share
  // the same short number still get different ids. The label prefers the short number.
  return {
    // `id` stays as the joined-string fallback so the React key is unique
    // across rows that happen to share the same numeric handle.
    id: `${prefix}-${ticketLabel ?? fallbackId}`,
    ticketLabel: ticketLabel ?? numericFallback ?? fallbackId,
  };
}

// Turns one order from the server into a list row.
/**
 * Maps a LoginOrder DTO from GET /api/v2/orders/{login}
 * into the HistoryRow format used by the list renderer.
 *
 * Real response uses `price_open` (not `price`), `time_setup` (order placed),
 * and `time_done` (order completed). For closed orders, `time_done` is shown
 * as the primary timestamp since it represents when the position was closed.
 *
 * Price readouts use the shared integer-digit display rules.
 * Status forwarded so the row badge can colour-code filled vs closed/canceled.
 * Comment forwarded as `note` — shows EA name or manual annotation.
 */
function mapOrderToRow(o: LoginOrder): HistoryRow {
  const source = o as unknown as Record<string, unknown>;

  // Finished orders show when they were done; others show when they were placed.
  // Closed orders: show time_done (when position closed) as primary time.
  // Filled/open orders: show time_setup (when order was placed).
  const displayTime = o.time_done > 0 ? o.time_done : o.time_setup;
  const identity = buildHistoryRowIdentity('ho', source, [o.symbol, o.side, displayTime, o.volume]);

  // Row text: "symbol side size" on top and "type at price" below. Orders have no profit. The
  // status (filled, canceled, ...) is shown as a colored badge.
  const line1 = `${o.symbol ?? ''} ${o.side ?? ''} ${(o.volume ?? 0).toFixed(2)}`;
  const parsed = parseLine1(line1);
  return {
    ...identity,
    line1,
    parsedSymbol: parsed.symbol,
    parsedSide: parsed.side,
    parsedVolume: parsed.volume,
    line2: `${o.type ?? 'market'} at ${formatBackendPrice(o.price_open ?? 0)}`,
    time: safeTimeStr(displayTime),
    openTime: safeTimeStr(o.time_setup ?? displayTime),
    closeTime: safeTimeStr(o.time_done ?? displayTime),
    status: String(o.status).toLowerCase(),
    recordKind: 'order',
    profit: null,
    note: o.comment?.trim() || undefined,
  };
}

// Turns one deal from the server into a list row. Deposits and withdrawals get a simple row;
// trades get symbol, direction, in/out, size, price and profit.
/**
 * Maps a Deal DTO from GET /api/v2/deals/{login}
 * into the HistoryRow format used by the list renderer.
 *
 * Price precision: forex pairs need 5 decimal places (3 for JPY pairs).
 * Fee: included in the net profit — `fee` is a broker cost separate from commission.
 * Comment: forwarded as a `note` so the EA or manual annotation is visible.
 */
function mapDealToRow(d: Deal): HistoryRow {
  const source = d as unknown as Record<string, unknown>;

  // Is this deal really a deposit, withdrawal or other balance change?
  const balanceOperation = resolveDealBalanceOperation(d);

  // Yes: show it as a money movement, not as a trade.
  if (balanceOperation) {
    // The row title: "Withdrawal", "Deposit" or "Balance".
    // Balance/deposit/withdrawal rows are account ledger movements, not trades.
    // Keep profit null so deposits never inflate trade P/L or win-rate stats.
    const label =
      balanceOperation.kind === 'withdrawal'
        ? 'Withdrawal'
        : balanceOperation.kind === 'deposit'
          ? 'Deposit'
          : 'Balance';

    const identity = buildHistoryRowIdentity('hd', source, [label, d.time, balanceOperation.amount]);
    const dealTimeStr = safeTimeStr(d.time);

    // Balance row: the amount with a plus or minus sign, the same time in all three time fields,
    // and no profit.
    return {
      ...identity,
      line1: label,
      parsedSymbol: label,
      parsedSide: '',
      parsedVolume: '',
      line2: `${fmt.pnlPrecise(balanceOperation.amount)} balance operation`,
      time: dealTimeStr,
      openTime: dealTimeStr,
      closeTime: dealTimeStr,
      profit: null,
      note: d.comment?.trim() || undefined,
    };
  }

  // A normal trade deal: buy or sell, and whether it opened ("in") or closed ("out") a position.
  const direction = d.action === 'deal_buy' ? 'buy' : 'sell';
  const entry = d.entry === 'entry_in' ? 'in' : 'out';
  const timeStr = safeTimeStr(d.time);

  // Use symbol-aware decimal places: JPY pairs → 3 dp, all others → 5 dp

  // Add up the costs of this deal.
  // Net profit includes swap, commission, and fee (all are real P&L costs).
  // entry_in deals (opening a position) typically have 0 profit but non-zero
  // commission/fee — we show those as a cost by including them. entry_out
  // deals close the position and realise the full P&L including all costs.
  const netCosts = (d.swap || 0) + (d.commission || 0) + (d.fee || 0);

  // Only closing deals have a profit to show; it includes all costs. Opening deals show no profit.
  const netProfit = d.entry === 'entry_out' ? d.profit + netCosts : null;
  const identity = buildHistoryRowIdentity('hd', source, [d.symbol, d.action, d.entry, d.time, d.volume]);

  // Row text: "EURUSD buy,in" on top and "size at price" below.
  const line1 = `${d.symbol} ${direction},${entry}`;
  const parsed = parseLine1(line1);
  return {
    ...identity,
    line1,
    parsedSymbol: parsed.symbol,
    parsedSide: parsed.side,
    parsedVolume: parsed.volume,
    line2: `${(d.volume ?? 0).toFixed(2)} at ${formatBackendPrice(d.price ?? 0)}`,
    time: timeStr,
    openTime: timeStr,
    closeTime: timeStr,
    profit: netProfit,

    // Only forward non-empty comments — EA names, manual notes, or reason codes
    note: d.comment?.trim() || undefined,
  };
}

// Turns one closed trade into a list row for the Positions tab. Field names differ between
// servers, so every value is looked up under several names.
function mapClosedPositionToRow(position: ClosedPosition): HistoryRow {
  const source = position as unknown as Record<string, unknown>;

  // Read symbol, side, size and open price.
  const symbol = pickTrimmedString(source, ['symbol', 'Symbol', 'instrument', 'name']) ?? '';
  const side = resolveClosedPositionSide(source, position.side);
  const volume = pickFiniteNumber(source, ['volume', 'lots', 'lot', 'volume_closed', 'volumeClosed']) ?? 0;
  const openPrice = pickFiniteNumber(source, ['price_open', 'priceOpen', 'open_price', 'openPrice', 'open']) ?? 0;

  // Close price; if missing, the last known price; if that is missing too, the open price.
  const closePrice =
    pickFiniteNumber(source, ['price_close', 'priceClose', 'close_price', 'closePrice', 'close']) ??
    pickFiniteNumber(source, ['price_current', 'priceCurrent', 'current_price', 'currentPrice', 'price']) ??
    openPrice;

  // Open time.
  const openTimeRaw = pickHistoryTime(source, ['time_create', 'timeCreate', 'open_time', 'openTime', 'time_open', 'timeOpen', 'created_at']);

  // The time shown on the card: the close time, else the last update time, else the open time.
  const displayTime =
    pickHistoryTime(source, ['time_close', 'timeClose', 'close_time', 'closeTime', 'time_done', 'timeDone', 'closed_at', 'time']) ??
    pickHistoryTime(source, ['time_update', 'timeUpdate', 'updated_at']) ??
    openTimeRaw;

  // Optional comment, and net profit including swap, commission and fee.
  const note = pickTrimmedString(source, ['comment', 'reason', 'description']);
  const netProfit = resolveClosedPositionNetProfit(position);
  const identity = buildHistoryRowIdentity('hp', source, [symbol, side, displayTime, volume]);
  const displayTimeStr = safeTimeStr(displayTime);

  // Build the row. Besides the display text, the raw values are kept for the closed-position card.
  const line1 = `${symbol} ${side} ${volume.toFixed(2)}`;
  const parsed = parseLine1(line1);
  return {
    ...identity,
    line1,
    parsedSymbol: parsed.symbol,
    parsedSide: parsed.side,
    parsedVolume: parsed.volume,
    line2: `${formatBackendPrice(openPrice)} → ${formatBackendPrice(closePrice)}`,
    time: displayTimeStr,
    openTime: safeTimeStr(openTimeRaw ?? displayTime),
    closeTime: displayTimeStr,
    status: 'closed',
    recordKind: 'closed-position',
    profit: netProfit,
    note,

    // Raw values used by the closed-position card layout.
    symbolRaw: symbol,
    sideRaw: side,
    volumeNum: volume,
    openPrice,
    closePrice,
  };
}

// The real History screen. "isScreenFocused" is true while the History tab is the visible tab.
// memo means: skip redrawing when the props did not change.
/**
 * Main screen for the History tab, displaying past trades, closed positions, and account operations over a selected time period.
 */
const HistoryScreenInner = memo(function HistoryScreenInner({ isScreenFocused }: { isScreenFocused: boolean }) {
  // useState is a value the screen remembers; changing it redraws the screen. These hold the
  // chosen tab (Positions first) and the chosen sort order.
  const [tab, setTab] = useState<Tab>('Positions');
  const [sortBy, setSortBy] = useState<SortBy>('Default');

  // Opens the date filter layer on top of this screen. useCallback keeps the same function between
  // redraws so child parts do not redraw for nothing. The action is timed for speed checks.
  const openHistoryFilter = useCallback(() => {
    // Chart-options-class retained host: first paint in this press turn, no stack push.
    runImmediateAction('history.filter.open', () => {
      showHistoryFilterHost();
    });
  }, []);

  // Read the saved date filter and account details from the user preferences store. "useShallow"
  // redraws only when one of these four values really changes.
  const { historyRange, historyFromMs, historyToMs, accountDetails } = useUserPreferences(
    useShallow((state) => ({
      historyRange: state.historyRange,
      historyFromMs: state.historyFromMs,
      historyToMs: state.historyToMs,
      accountDetails: state.accountDetails,
    })),
  );

  // Whether the summary details grid is open (saved, so it is remembered next time), and its
  // setter.
  const historySummaryDetailsVisible = useUserPreferences((state) => state.historySummaryDetailsVisible);
  const setHistorySummaryDetailsVisible = useUserPreferences((state) => state.setHistorySummaryDetailsVisible);

  // Function that opens the bottom sheet used for "Sort By".
  const showHistoryActionSheet = useUIState((s) => s.showHistoryActionSheet);

  // Theme colors, whether the summary should scroll with the list (small screens or large text),
  // and the translation function.
  const T = useTheme();
  const scrollSummary = shouldScrollTradingSummary(useResponsiveLayout());
  const { t } = useTranslation();

  // The list follows theme changes right away while visible. While hidden it follows them a little
  // later (after a short delay) so a theme switch on another screen stays fast.
  const isDark = useIsDarkTheme();
  const listThemeMode = useActiveOrDeferredThemeMode(isScreenFocused, 560);
  const listIsDark = isScreenFocused ? isDark : listThemeMode === 'dark';

  // Pick the color set and styles for the list. useMemo remembers a calculated value and only
  // recalculates it when the listed inputs change.
  const listT = listIsDark ? GDark : GLight;
  const styles = useMemo(() => makeStyles(listT, listIsDark), [listT, listIsDark]);

  // The "Sort By" sheet: title, plain MT5-like look, opens at once with a slide, and one choice
  // per sort option with the current one marked. Choosing an option changes the sort as a
  // low-priority update ("startTransition") so the tap itself stays smooth.
  const historySortSheetConfig = useMemo<Parameters<typeof showHistoryActionSheet>[0]>(() => ({
    title: t('Sort By'),
    presentation: 'mt5Plain',
    detent: 'adaptive',
    instantOpen: true,
    entryMotion: 'mt5Slide',
    runActionAfterClose: false,

    // A name for exactly this version of the sheet, so a prepared copy can be shown at once.
    visualKey: `history.sortBy|${sortBy}|${t('Sort By')}`,
    actions: SORT_OPTIONS.map((option) => ({
      label: t(option),
      selected: option === sortBy,
      onPress: () => startTransition(() => setSortBy(option)),
    })),
  }), [sortBy, t]);

  // Opens the Sort By sheet when the sort button is tapped (timed for speed checks).
  const openHistorySortSheet = useCallback(() => {
    runImmediateAction('history.sortSheet.open', () =>
      showHistoryActionSheet(historySortSheetConfig),
    );
  }, [historySortSheetConfig, showHistoryActionSheet]);

  // Prepare the Sort By sheet in the background while History is visible.
  const preloadHistoryActionSheet = useUIState((s) => s.preloadScopedActionSheet);

  // useEffect runs after the screen is drawn and again when the listed values change.
  useEffect(() => {
    // Not visible: no need to prepare the sheet.
    if (!isScreenFocused) {
      return;
    }

    // Build the sheet ahead of time so opening it does not need extra work on the tap.
    // Warm the shared history host with the Sort By config so open never pays
    // first-measure cost on the press frame (same idea as chart ⋮ preload).
    preloadHistoryActionSheet('history', historySortSheetConfig);
  }, [historySortSheetConfig, isScreenFocused, preloadHistoryActionSheet]);

  // The trading account number, and whether the app is in the foreground.
  // ── Live API data via TanStack Query ─────────────────────────────────
  // GET /api/v2/positions/{login}/history — closed position history
  // GET /api/v2/account/deals             — deal history (JWT-resolved, date-range aware)
  // GET /api/v2/orders/{login}            — order history (login-based, verified real fields)
  const accountLogin = useResolvedTradingLogin();
  const appForeground = useAppForeground();

  // Listen to history data only while History is visible and the app is open.
  // Disabling polling alone still observes shared cache writes. Unsubscribe
  // the retained tab so live deals do not remap hidden history rows. Subscribe
  // immediately on focus to adopt cached results before deferred network work.
  const historySubscribed = isScreenFocused && appForeground;

  // Allow network loading a short moment after that, so switching to the tab is not slowed down.
  const historyDataActive = useDeferredActiveFlag(historySubscribed);

  // Today's date as text. It is listed as an input below so presets such as "Today" move to the
  // new day after midnight.
  // Cached data shows instantly on tab focus; the focus-refetch effect below
  // refreshes in the background without blocking the transition.
  // /positions/{login}/history is paged by from/to time windows (contract
  // 6.4), so the selected range is passed down instead of loading everything.
  const historyDayKey = new Date().toDateString();

  // The real start and end of the chosen period, in milliseconds.
  const { fromMs: effectiveHistoryFromMs, toMs: effectiveHistoryToMs } = useMemo(
    () => resolveEffectiveHistoryDateRange(historyRange, historyFromMs, historyToMs),
    [historyRange, historyFromMs, historyToMs, historyDayKey],
  );

  // The same range in seconds, the unit the server expects. Missing ends stay open.
  const positionHistoryRange = useMemo(() => {
    return {
      from: effectiveHistoryFromMs != null ? Math.floor(effectiveHistoryFromMs / 1000) : undefined,
      to: effectiveHistoryToMs != null ? Math.floor(effectiveHistoryToMs / 1000) : undefined,
    };
  }, [effectiveHistoryFromMs, effectiveHistoryToMs]);

  // Load the closed positions for the chosen range. Each query gives its data, a "load again"
  // function, a "still loading" flag and an "error" flag. "enabled" allows network loading;
  // "subscribed" listens to updates in the shared data cache.
  const { data: rawPositionHistory = EMPTY_CLOSED_POSITIONS, refetch: refetchPositionHistory, isPending: positionsPending, isError: positionsError } = usePositionHistoryQuery(accountLogin, {
    enabled: historyDataActive,
    subscribed: historySubscribed,
    from: positionHistoryRange.from,
    to: positionHistoryRange.to,
  });

  // Load the deals. "historyComplete" is false when the server could not send every deal.
  const { data: rawDeals = EMPTY_DEALS, refetch: refetchDeals, isPending: dealsPending, isError: dealsError, historyComplete } = useAccountDealsQuery({
    login: accountLogin,
    enabled: historyDataActive,
    subscribed: historySubscribed,
  });

  // Load the orders for the chosen range.
  const { data: rawOrders = EMPTY_ORDERS, refetch: refetchOrders, isPending: ordersPending, isError: ordersError } = useOrdersByLoginQuery(accountLogin, {
    enabled: historyDataActive,
    subscribed: historySubscribed,
    from: positionHistoryRange.from,
    to: positionHistoryRange.to,
  });

  // useRef is a box that keeps a value between redraws without causing a redraw. Here it remembers
  // whether loading was active last time.
  // ── Refetch on tab focus ─────────────────────────────────────────────
  // When the user switches to the History tab, immediately fetch fresh data
  // from the server. This ensures that trades closed on other screens (Trade,
  // Chart, etc.) appear in the list without waiting for the polling interval.
  const wasFocusedRef = useRef(historyDataActive);
  useEffect(() => {
    // The user just came (back) to History: reload all three lists at once, so trades closed on
    // other screens show up without waiting for the next automatic refresh.
    if (historyDataActive && !wasFocusedRef.current) {
      refetchPositionHistory();
      refetchDeals();
      refetchOrders();
    }

    wasFocusedRef.current = historyDataActive;
  }, [historyDataActive, isScreenFocused, refetchPositionHistory, refetchDeals, refetchOrders]);

  // The account id shown in the details grid, and the login as text for the summary query.
  const accountLoginStr = String(accountDetails?.id ?? accountLogin ?? '—');
  const accountLoginString = accountLogin !== undefined ? String(accountLogin) : undefined;

  // Load the account summary (balance, currency) from the server.
  // ── Account Summary from backend API ────────────────────────────────
  // GET /api/account/summary — provides balance, currency, leverage, etc.
  // Falls back to WebSocket live state for balance if API hasn't responded yet.
  const { data: accountSummary } = useAccountSummary(accountLoginString, {
    enabled: historyDataActive,
    subscribed: historySubscribed,
  });

  // Prefer the real-time live balance whenever metrics have arrived so switching to History
  // right after closing a trade never flashes a stale pre-close REST balance.
  // Gate background updates on focus so hidden History never re-renders while scrolling other tabs.
  const retainedLiveAccountRef = useRef<{ hasMetrics: boolean; balance: number } | null>(null);
  if (retainedLiveAccountRef.current === null) {
    const initialLiveAccount = useLiveAccountState.getState();
    retainedLiveAccountRef.current = {
      hasMetrics: initialLiveAccount.hasMetrics,
      balance: initialLiveAccount.balance,
    };
  }
  const liveAccountSnapshot = useLiveAccountState(
    useShallow((s) => (
      isScreenFocused
        ? { hasMetrics: s.hasMetrics, balance: s.balance }
        : retainedLiveAccountRef.current as { hasMetrics: boolean; balance: number }
    )),
  );
  if (isScreenFocused) {
    retainedLiveAccountRef.current = liveAccountSnapshot;
  }
  const hasLiveMetrics = liveAccountSnapshot.hasMetrics;
  const liveBalance = liveAccountSnapshot.balance;

  // No account (not logged in): balance 0.
  const balance = accountLogin !== undefined ? (hasLiveMetrics ? liveBalance : (accountSummary?.balance ?? liveBalance)) : 0;

  // Account currency; USD until the server says otherwise.
  const currency = accountSummary?.currency ?? 'USD';

  // Orders inside the chosen period (none when there is no account).
  const orderHistory = useMemo(
    () => (accountLogin !== undefined ? filterOrderRecordsByDateRange(rawOrders, effectiveHistoryFromMs, effectiveHistoryToMs) : EMPTY_ORDERS),
    [accountLogin, rawOrders, effectiveHistoryFromMs, effectiveHistoryToMs],
  );

  // Trades this app closed a moment ago, kept locally so they show before the server lists them.
  // Demo brokers (and occasionally real brokers under load) don't always
  // populate /positions/{login}/history immediately after a close, so we
  // also rebuild closed positions from the deals stream and merge the two
  // sources. The history endpoint wins on collisions when it does return
  // a record. This is what makes freshly-closed demo trades show up here.
  type RetainedRecentlyClosedState = Pick<
    ReturnType<typeof usePositionsState.getState>,
    'recentlyClosedPositions' | 'recentlyClosedDeals'
  >;
  const retainedRecentlyClosedRef = useRef<RetainedRecentlyClosedState | null>(null);
  if (retainedRecentlyClosedRef.current === null) {
    const initialPositions = usePositionsState.getState();
    retainedRecentlyClosedRef.current = {
      recentlyClosedPositions: initialPositions.recentlyClosedPositions,
      recentlyClosedDeals: initialPositions.recentlyClosedDeals,
    };
  }
  const recentlyClosedSnapshot = usePositionsState(
    useShallow((s): RetainedRecentlyClosedState => (
      isScreenFocused
        ? {
            recentlyClosedPositions: s.recentlyClosedPositions,
            recentlyClosedDeals: s.recentlyClosedDeals,
          }
        : retainedRecentlyClosedRef.current as RetainedRecentlyClosedState
    )),
  );
  if (isScreenFocused) {
    retainedRecentlyClosedRef.current = recentlyClosedSnapshot;
  }
  const recentlyClosedPositions = recentlyClosedSnapshot.recentlyClosedPositions;
  const recentlyClosedDeals = recentlyClosedSnapshot.recentlyClosedDeals;

  // Closed trades rebuilt from the deals.
  const derivedClosedPositions = useMemo(
    () => deriveClosedPositionsFromDeals(rawDeals),
    [rawDeals],
  );

  // Join the server's closed positions with the rebuilt ones, then with the just-closed ones,
  // dropping duplicates (server rows win).
  const mergedClosedPositions = useMemo(
    () => mergeClosedPositionSources(
      mergeClosedPositionSources(rawPositionHistory, derivedClosedPositions),
      recentlyClosedPositions,
    ),
    [rawPositionHistory, derivedClosedPositions, recentlyClosedPositions],
  );

  // Closed trades inside the chosen period.
  const positionHistory = useMemo(
    () => (accountLogin !== undefined ? filterClosedRecordsByDateRange(mergedClosedPositions, effectiveHistoryFromMs, effectiveHistoryToMs) : EMPTY_CLOSED_POSITIONS),
    [accountLogin, mergedClosedPositions, effectiveHistoryFromMs, effectiveHistoryToMs],
  );

  // Merge locally synthesized closing (`entry_out`) deals with server deals so History -> Deals
  // shows a freshly closed trade at 0ms while deduplicating cleanly once the server catches up.
  const mergedDeals = useMemo(() => {
    if (recentlyClosedDeals.length === 0) return rawDeals;
    if (rawDeals.length === 0) return recentlyClosedDeals;

    const seenTickets = new Set<number>();
    const seenOutPositions = new Set<number>();
    const outSignatures: Array<{ symbol: string; volume: number; time: number }> = [];

    for (const deal of rawDeals) {
      if (Number.isFinite(deal.ticket) && deal.ticket > 0) {
        seenTickets.add(deal.ticket);
      }
      if (
        deal.entry === 'entry_out' &&
        typeof deal.position_ticket === 'number' &&
        Number.isFinite(deal.position_ticket) &&
        deal.position_ticket > 0
      ) {
        seenOutPositions.add(deal.position_ticket);
      }
      if (deal.entry === 'entry_out') {
        outSignatures.push({
          symbol: String(deal.symbol ?? '').trim().toUpperCase(),
          volume: Number(deal.volume) || 0,
          time: Number(deal.time) || 0,
        });
      }
    }

    const freshLocalDeals = recentlyClosedDeals.filter((deal) => {
      if (Number.isFinite(deal.ticket) && deal.ticket > 0 && seenTickets.has(deal.ticket)) {
        return false;
      }
      if (
        deal.entry === 'entry_out' &&
        typeof deal.position_ticket === 'number' &&
        Number.isFinite(deal.position_ticket) &&
        seenOutPositions.has(deal.position_ticket)
      ) {
        return false;
      }
      const sym = String(deal.symbol ?? '').trim().toUpperCase();
      const vol = Number(deal.volume) || 0;
      const dealTime = Number(deal.time) || 0;
      return !outSignatures.some(
        (sig) => sig.symbol === sym && Math.abs(sig.volume - vol) < 1e-4 && Math.abs(sig.time - dealTime) <= 2,
      );
    });

    return freshLocalDeals.length > 0 ? [...freshLocalDeals, ...rawDeals] : rawDeals;
  }, [rawDeals, recentlyClosedDeals]);

  // Deals inside the chosen period.
  const dealHistory = useMemo(
    () => (accountLogin !== undefined ? filterClosedRecordsByDateRange(mergedDeals, effectiveHistoryFromMs, effectiveHistoryToMs) : EMPTY_DEALS),
    [accountLogin, mergedDeals, effectiveHistoryFromMs, effectiveHistoryToMs],
  );

  // Totals for the details grid: swap, commission, closed P/L and deposit.
  // Keep all money math in one pure helper: closed P/L includes swap,
  // commission, and fee once; deposit prefers exact ledger rows when present.
  const historyMoneySummary = useMemo(
    () => calculateHistoryMoneySummary({
      closedPositions: positionHistory,
      deals: accountLogin !== undefined ? rawDeals : EMPTY_DEALS,
      balance,
    }),
    [accountLogin, positionHistory, rawDeals, balance],
  );

  const { closedSwap, closedCommission, totalClosedPnl, deposit } = historyMoneySummary;

  // Remembers the last list of each kind and the rows made from it. If the list has not changed,
  // the old rows are reused instead of being built again (faster tab switches).
  const mappedCacheRef = useRef<{
    ordersSrc: LoginOrder[];
    ordersRows: HistoryRow[];
    dealsSrc: Deal[];
    dealsRows: HistoryRow[];
    positionsSrc: ClosedPosition[];
    positionsRows: HistoryRow[];
  }>({
    ordersSrc: EMPTY_ORDERS,
    ordersRows: [],
    dealsSrc: EMPTY_DEALS,
    dealsRows: [],
    positionsSrc: EMPTY_CLOSED_POSITIONS,
    positionsRows: [],
  });

  // The rows for the chosen tab, before sorting.
  const baseData = useMemo<HistoryRow[]>(() => {
    const cache = mappedCacheRef.current;

    // Order rows: rebuild only when the order list changed. The same idea is used for deals and
    // closed positions below.
    const getOrderRows = () => {
      if (cache.ordersSrc !== orderHistory) {
        cache.ordersSrc = orderHistory;
        cache.ordersRows = orderHistory.map(mapOrderToRow);
      }

      return cache.ordersRows;
    };

    // Deal rows, rebuilt only when the deal list changed.
    const getDealRows = () => {
      if (cache.dealsSrc !== dealHistory) {
        cache.dealsSrc = dealHistory;
        cache.dealsRows = dealHistory.map(mapDealToRow);
      }

      return cache.dealsRows;
    };

    // Closed-position rows, rebuilt only when the closed-position list changed.
    const getPositionRows = () => {
      if (cache.positionsSrc !== positionHistory) {
        cache.positionsSrc = positionHistory;
        cache.positionsRows = positionHistory.map(mapClosedPositionToRow);
      }

      return cache.positionsRows;
    };

    // Pick the rows for the active tab. "Deals & Orders" shows deals first, then orders. Positions
    // is the default.
    // GET /api/v2/account/orders — real order history, replaces static mock
    if (tab === 'Orders') return getOrderRows();
    if (tab === 'Deals') return getDealRows();
    if (tab === 'Deals & Orders') return [...getDealRows(), ...getOrderRows()];

    return getPositionRows();
  }, [tab, dealHistory, orderHistory, positionHistory]);

  // Give every row a stable list key before sorting, then sort in the chosen order.
  const keyedBaseData = useMemo(() => keyHistoryRows(baseData), [baseData]);
  const data = useMemo(() => sortHistoryRows(keyedBaseData, sortBy), [keyedBaseData, sortBy]);

  // Draws one row of the list.
  const renderHistoryRow = useCallback(
    ({ item }: { item: HistoryRow }) => <HistoryItemRow item={item} T={listT} isDark={listIsDark} currency={currency} />,
    [listT, currency, listIsDark],
  );

  const iosScrollPauseHandlers = useIosScrollPauseHandlers();

  const handleSelectTab = useCallback((nextTab: Tab) => {
    startTransition(() => setTab(nextTab));
  }, []);

  // Opens the detailed Net Profit/Loss screen.
  const handleNetPnlPress = useCallback(() => {
    router.push({ pathname: '/history/filter', params: { view: 'net-pnl' } });
  }, []);

  // Rows that have a profit value (closed trades and closing deals).
  const profitRows = useMemo(
    () => data.filter((item) => typeof item.profit === 'number') as Array<HistoryRow & { profit: number }>,
    [data]
  );

  // Net P/L of the shown rows, added up.
  const netProfit = useMemo(() => profitRows.reduce((sum, item) => sum + item.profit, 0), [profitRows]);

  // Share of winning trades, as "NN%". "0%" when there are no profit rows.
  const winRate = useMemo(() => {
    if (!profitRows.length) return '0%';
    return `${calculateWinRatePercentFromPnl(profitRows.map((item) => item.profit))}%`;
  }, [profitRows]);

  // How many orders were filled (shown on the Orders tab).
  const filledCount = useMemo(() => data.filter((item) => item.status === 'filled').length, [data]);

  // Green for profit, red for loss, plain for zero.
  const netTone: Tone = netProfit > 0 ? 'positive' : netProfit < 0 ? 'negative' : 'neutral';

  // Translated name of the chosen period, and the symbol label (always all symbols here).
  const historyRangeLabel = t(historyRange);
  const historySymbolLabel = t('All symbols');

  // Opens or closes the summary details grid when the balance is tapped.
  const toggleHistorySummaryDetails = useCallback(() => {
    setHistorySummaryDetailsVisible(!historySummaryDetailsVisible);
  }, [historySummaryDetailsVisible, setHistorySummaryDetailsVisible]);

  // Show an error only when the lists this tab needs all failed. Tabs that use two lists can still
  // show something when only one of them failed.
  const historyError = accountLogin !== undefined && (tab === 'Orders' ? ordersError : tab === 'Deals' ? dealsError : tab === 'Deals & Orders' ? dealsError && ordersError : positionsError && dealsError);

  // Show "Loading" only when the list is still empty, data is being listened to, there is no
  // error, and a list this tab needs is still loading.
  const historyLoading =
    accountLogin !== undefined &&
    data.length === 0 &&
    (historySubscribed || historyDataActive) &&
    !historyError &&
    (tab === 'Orders'
      ? ordersPending
      : tab === 'Deals'
        ? dealsPending
        : tab === 'Deals & Orders'
          ? dealsPending || ordersPending
          : positionsPending || dealsPending);

  // "Retry" button: load again only the lists this tab needs.
  const retryHistory = useCallback(() => {
    // Hidden screen or no account: nothing to retry.
    if (!historyDataActive || accountLogin === undefined) return;
    if (tab === 'Orders') void refetchOrders();
    else if (tab === 'Deals') void refetchDeals();
    else if (tab === 'Deals & Orders') { void refetchDeals(); void refetchOrders(); }
    else { void refetchPositionHistory(); void refetchDeals(); }
  }, [accountLogin, historyDataActive, refetchDeals, refetchOrders, refetchPositionHistory, tab]);

  // Message for an empty list: an error text, or a warning that the server sent only part of the
  // deals (does not matter for the Orders tab). None when there is no account.
  const historyNotice = accountLogin === undefined ? null : historyError ? t('Could not refresh history. Please retry.') : tab !== 'Orders' && historyComplete === false ? t('History is incomplete. Some records and totals may be missing.') : null;

  // Dynamic iOS bottom clearance matching the active bottom tab bar height (falls back to 116 when outside tab context).
  const bottomTabBarHeight = useContext(BottomTabBarHeightContext);
  const listBottomPadding = Platform.OS === 'ios'
    ? (typeof bottomTabBarHeight === 'number' && bottomTabBarHeight > 0 ? bottomTabBarHeight + 20 : 116)
    : 32;

  const listContentContainerStyle = useMemo(
    () => [styles.listContent, { paddingBottom: listBottomPadding }],
    [listBottomPadding, styles.listContent],
  );

  const listEmptyComponent = useMemo(
    () => (
      <View style={{ padding: 24, alignItems: 'center', gap: 12 }} accessibilityLiveRegion="polite">
        {historyLoading ? <ActivityIndicator color={listT.accent} /> : null}
        <Text style={[styles.emptyText, { color: listT.textMuted }]}>{historyLoading ? t('Loading history...') : historyNotice ?? t('No history records')}</Text>
        {!historyLoading && historyNotice ? <FastPressable accessibilityRole="button" accessibilityLabel={t('Retry')} onPress={retryHistory}><Text style={{ color: listT.accent }}>{t('Retry')}</Text></FastPressable> : null}
      </View>
    ),
    [historyLoading, historyNotice, listT.accent, listT.textMuted, retryHistory, styles.emptyText, t],
  );

  // Everything under the top bar, built once and only rebuilt when one of the listed values
  // changes.
  const historyBodyContent = useMemo(() => {
    // The "Account Summary" title and the balance card.
    const historySummaryHeader = (
      <>
        <Text style={styles.accountSummaryHeading}>{t('Account Summary')}</Text>

        {/* Balance card. While the details are open, its bottom edge is squared so it joins the
            grid below. */}
        <View style={[styles.summaryBlock, historySummaryDetailsVisible && styles.summaryBlockFused]}>
          {/* The whole balance card is a button that opens or closes the details grid. */}
          <FastPressable
            onPress={toggleHistorySummaryDetails}
            latencyLabel="history.summary.toggle"
            accessibilityRole="button"
            accessibilityLabel="Toggle account summary details"
            accessibilityState={{ expanded: historySummaryDetailsVisible }}
            style={styles.summaryTop}
          >
            {/* "Balance" label on the left. */}
            <Text style={[styles.summaryLabel, { color: listT.textMuted }]}>{t('Balance')}</Text>

            {/* Balance amount and currency on the right. The amount shrinks to fit; "--" when
                unknown. */}
            <View style={styles.summaryBalanceInline}>
              <Text
                style={[styles.summaryBalanceValue, { color: listT.text, opacity: 0.9 }]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {typeof balance === 'number' && Number.isFinite(balance) ? fmt.decimal(balance) : '--'}
              </Text>
              <Text style={[styles.balanceQuickCurrency, { color: listT.textSub }]}>{currency}</Text>
            </View>
          </FastPressable>
        </View>
      </>
    );

    const listHeader = (
      <HistoryListHeader
        scrollSummary={scrollSummary}
        summaryHeader={scrollSummary ? historySummaryHeader : null}
        historySummaryDetailsVisible={historySummaryDetailsVisible}
        styles={styles}
        listIsDark={listIsDark}
        listT={listT}
        t={t}
        accountLoginStr={accountLoginStr}
        historySymbolLabel={historySymbolLabel}
        deposit={deposit}
        totalClosedPnl={totalClosedPnl}
        closedSwap={closedSwap}
        closedCommission={closedCommission}
        historyRangeLabel={historyRangeLabel}
        openHistoryFilter={openHistoryFilter}
        openHistorySortSheet={openHistorySortSheet}
        tab={tab}
        onSelectTab={handleSelectTab}
        historyLoading={historyLoading}
        historyError={historyError}
        dataLength={data.length}
        filledCount={filledCount}
        winRate={winRate}
        netProfit={netProfit}
        netTone={netTone}
        handleNetPnlPress={handleNetPnlPress}
      />
    );

    return (
      <>
        {/* On normal screens the balance stays fixed above the list. */}
        {!scrollSummary ? historySummaryHeader : null}

        {/* The scrolling list of history rows. Only a few rows are built at a time, and even fewer
            while the tab is hidden, to keep the app fast. Rows that scroll out of view are
            detached. */}
        <FlatList
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          style={styles.list}
          data={data}
          keyExtractor={historyRowKey}
          contentContainerStyle={listContentContainerStyle}
          showsVerticalScrollIndicator={false}
          initialNumToRender={isScreenFocused ? 8 : 3}
          maxToRenderPerBatch={8}
          updateCellsBatchingPeriod={Platform.OS === 'ios' ? 50 : 50}
          windowSize={isScreenFocused ? (Platform.OS === 'ios' ? 7 : 5) : 2}
          removeClippedSubviews={Platform.OS === 'android'}
          {...iosScrollPauseHandlers}

          // Everything above the rows scrolls with the list.
          ListHeaderComponent={listHeader}

          // How each row is drawn.
          renderItem={renderHistoryRow}

          // Shown when the list is empty: a spinner and "Loading history...", or the
          // error/incomplete message with a Retry button, or "No history records". Screen readers
          // announce changes.
          ListEmptyComponent={listEmptyComponent}
        />
      </>
    );

    // Values that make the screen body rebuild when they change.
  }, [
    accountLoginStr,
    balance,
    closedCommission,
    closedSwap,
    currency,
    data,
    deposit,
    filledCount,
    handleNetPnlPress,
    handleSelectTab,
    historyError,
    historyLoading,
    historyRangeLabel,
    historySummaryDetailsVisible,
    historySymbolLabel,
    iosScrollPauseHandlers,
    isScreenFocused,
    listContentContainerStyle,
    listEmptyComponent,
    listIsDark,
    listT,
    netProfit,
    netTone,
    openHistoryFilter,
    openHistorySortSheet,
    renderHistoryRow,
    scrollSummary,
    styles,
    t,
    tab,
    toggleHistorySummaryDetails,
    totalClosedPnl,
    winRate,
  ]);

  // The screen: dark background in dark mode, the "History" top bar, then the body above.
  return (
    <Screen noBottomInset style={isDark ? { backgroundColor: '#121212' } : undefined}>
      <AppHeader title={t('History')} noBorder />
      {historyBodyContent}
    </Screen>
  );
});

/**
 * The History tab screen used by the app's router. It passes "is this tab visible" one frame late,
 * so switching tabs first shows the old content and the heavier update follows on the next frame.
 * The account gate rebuilds the screen from scratch when the user logs in or out.
 */
export function HistoryScreen() {
  const isScreenFocused = useIsFocused();
  const deferredScreenFocused = useNextFrameValue(isScreenFocused);
  return <AccountPageGate page="History"><HistoryScreenInner isScreenFocused={deferredScreenFocused} /></AccountPageGate>;
}

const HistoryListHeader = memo(function HistoryListHeader({
  scrollSummary,
  summaryHeader,
  historySummaryDetailsVisible,
  styles,
  listIsDark,
  listT,
  t,
  accountLoginStr,
  historySymbolLabel,
  deposit,
  totalClosedPnl,
  closedSwap,
  closedCommission,
  historyRangeLabel,
  openHistoryFilter,
  openHistorySortSheet,
  tab,
  onSelectTab,
  historyLoading,
  historyError,
  dataLength,
  filledCount,
  winRate,
  netProfit,
  netTone,
  handleNetPnlPress,
}: {
  scrollSummary: boolean;
  summaryHeader: ReactNode;
  historySummaryDetailsVisible: boolean;
  styles: ReturnType<typeof createHistoryStyles>;
  listIsDark: boolean;
  listT: ThemeColors;
  t: (key: string) => string;
  accountLoginStr: string;
  historySymbolLabel: string;
  deposit: number;
  totalClosedPnl: number;
  closedSwap: number;
  closedCommission: number;
  historyRangeLabel: string;
  openHistoryFilter: () => void;
  openHistorySortSheet: () => void;
  tab: Tab;
  onSelectTab: (nextTab: Tab) => void;
  historyLoading: boolean;
  historyError: boolean;
  dataLength: number;
  filledCount: number;
  winRate: string;
  netProfit: number;
  netTone: Tone;
  handleNetPnlPress: () => void;
}) {
  return (
    <>
      {/* On small screens or with large text, the balance scrolls with the list instead of
          staying fixed. */}
      {scrollSummary ? summaryHeader : null}

      {/* Summary details grid, only while opened. It looks like the bottom half of the
          balance card. */}
      {historySummaryDetailsVisible ? (
        <View style={[styles.summaryDetailsCard, scrollSummary && styles.summaryDetailsCardScrolling]}>
          {/* Grid row: Account ID and Symbol. */}
          <View style={[styles.gridRow, { borderBottomWidth: 1, borderBottomColor: listIsDark ? 'rgba(255,255,255,0.06)' : listT.borderSubtle }]}>
            <View style={[styles.gridCol, { borderRightWidth: 1, borderRightColor: listIsDark ? 'rgba(255,255,255,0.06)' : listT.borderSubtle }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[styles.gridLabel, { color: listIsDark ? 'rgba(148,163,184,0.5)' : listT.textMuted }]}>{t('Account ID')}:</Text>
              </View>
              <Text style={[styles.gridValue, { color: listT.text, opacity: 0.7 }]}>{accountLoginStr}</Text>
            </View>
            <View style={styles.gridCol}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[styles.gridLabel, { color: listIsDark ? 'rgba(148,163,184,0.5)' : listT.textMuted }]}>{t('Symbol')}:</Text>
              </View>
              <Text style={[styles.gridValue, { color: listT.text, opacity: 0.7 }]}>{historySymbolLabel}</Text>
            </View>
          </View>

          {/* Grid row: Deposit and Closed P/L (green when zero or more, red when negative). */}
          <View style={[styles.gridRow, { borderBottomWidth: 1, borderBottomColor: listIsDark ? 'rgba(255,255,255,0.06)' : listT.borderSubtle }]}>
            <View style={[styles.gridCol, { borderRightWidth: 1, borderRightColor: listIsDark ? 'rgba(255,255,255,0.06)' : listT.borderSubtle }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[styles.gridLabel, { color: listIsDark ? 'rgba(148,163,184,0.5)' : listT.textMuted }]}>{t('Deposit')}:</Text>
              </View>
              <Text style={[styles.gridValue, { color: listT.text, opacity: 0.7 }]}>{fmt.int(deposit)}</Text>
            </View>
            <View style={styles.gridCol}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[styles.gridLabel, { color: listIsDark ? 'rgba(148,163,184,0.5)' : listT.textMuted }]}>{t('Closed P/L')}:</Text>
              </View>
              <Text style={[styles.gridValue, { color: totalClosedPnl >= 0 ? listT.up : listT.down, opacity: 0.9 }]}>{fmt.pnl(totalClosedPnl)}</Text>
            </View>
          </View>

          {/* Grid row: Swap and Commission of the closed trades. */}
          <View style={[styles.gridRow, { borderBottomWidth: 1, borderBottomColor: listIsDark ? 'rgba(255,255,255,0.06)' : listT.borderSubtle }]}>
            <View style={[styles.gridCol, { borderRightWidth: 1, borderRightColor: listIsDark ? 'rgba(255,255,255,0.06)' : listT.borderSubtle }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[styles.gridLabel, { color: listIsDark ? 'rgba(148,163,184,0.5)' : listT.textMuted }]}>{t('Swap')}:</Text>
              </View>
              <Text style={[styles.gridValue, { color: listT.text, opacity: 0.7 }]}>{fmt.pnl(closedSwap)}</Text>
            </View>
            <View style={styles.gridCol}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[styles.gridLabel, { color: listIsDark ? 'rgba(148,163,184,0.5)' : listT.textMuted }]}>{t('Commission')}:</Text>
              </View>
              <Text style={[styles.gridValue, { color: listT.text, opacity: 0.7 }]}>{fmt.pnl(closedCommission)}</Text>
            </View>
          </View>

          {/* Grid row: the date Range in accent color. Tapping it opens the date filter. */}
          <View style={styles.gridRow}>
            <FastPressable
              style={styles.gridCol}
              onPress={openHistoryFilter}
              activateOnPressIn={Platform.OS !== 'ios'}
              latencyLabel="history.filter.open"
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[styles.gridLabel, { color: listIsDark ? 'rgba(148,163,184,0.5)' : listT.textMuted }]}>{t('Range')}:</Text>
              </View>
              <Text style={[styles.gridValue, { color: listT.accent, opacity: 1 }]}>{historyRangeLabel}</Text>
            </FastPressable>
          </View>
        </View>
      ) : null}

      {/* Controls card. */}
      {/* ── Controls Card ── */}
      <View style={styles.topBlock}>
        {/* Top line: Sort button, tabs, filter (clock) button. */}
        <View style={styles.topControlsRow}>
          {/* Sort button (up/down arrows). On iOS fire on release so vertical drags never misfire. */}
          <FastPressable
            style={styles.iconButton}
            onPress={openHistorySortSheet}
            accessibilityRole="button"
            accessibilityLabel={t('Sort By')}
            latencyLabel="history.sort.open"
            activateOnPressIn={Platform.OS !== 'ios'}
            unstable_pressDelay={0}
          >
            <Ionicons name='swap-vertical-outline' size={20} color={listT.text} />
          </FastPressable>

          {/* The tab switch. "Deals & Orders" is a bit wider for its longer name. Switching
              tabs is a low-priority update so the tap stays smooth. */}
          <View style={styles.segment}>
            {TABS.map((item) => (
              <FastPressable
                key={item}
                style={[
                  styles.segmentButton,
                  item === 'Deals & Orders' && styles.segmentButtonWide,
                  tab === item && styles.segmentButtonActive,
                ]}
                onPress={() => onSelectTab(item)}
                latencyLabel={`history.tab.${item}`}
              >
                {/* Tab name; it shrinks a little to fit on one line. */}
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78} style={[styles.segmentText, { color: tab === item ? listT.text : listT.textMuted }]}>{t(item)}</Text>
              </FastPressable>
            ))}
          </View>

          {/* Clock button that opens the date filter. Gated on iOS so vertical list scrolling never misfires. */}
          <FastPressable
            style={styles.iconButton}
            onPress={openHistoryFilter}
            activateOnPressIn={Platform.OS !== 'ios'}
            activateOnTouchStart={Platform.OS !== 'ios'}
            unstable_pressDelay={0}
            latencyLabel="history.range.open"
          >
            <Ionicons name='time-outline' size={20} color={listT.text} />
          </FastPressable>
        </View>

        {/* Row of metric pills. */}
        <View style={styles.metricsRow}>
          {/* Range pill: the chosen period; tapping it opens the date filter. */}
          <MetricPill
            label={t('Range')}
            value={historyRangeLabel}
            icon='calendar-outline'
            tone='neutral'
            T={listT}
            isDark={listIsDark}
            onPress={openHistoryFilter}
          />

          {/* Second pill: on Orders, filled orders out of all orders; on other tabs, the
              win rate. Shows "--" while loading or when loading failed with nothing to
              show. */}
          <MetricPill
            label={tab === 'Orders' ? t('Filled') : t('Win Rate')}
            value={historyLoading || (historyError && dataLength === 0) ? '--' : tab === 'Orders' ? `${filledCount} / ${dataLength}` : winRate}
            icon={tab === 'Orders' ? 'checkmark-done-outline' : 'stats-chart-outline'}
            tone={tab === 'Orders' ? (filledCount > 0 ? 'positive' : 'neutral') : 'positive'}
            T={listT}
            isDark={listIsDark}
          />

          {/* Trades pill: number of rows shown. */}
          <MetricPill label={t('Trades')} value={historyLoading || (historyError && dataLength === 0) ? '--' : String(dataLength)} icon='layers-outline' tone='neutral' T={listT} isDark={listIsDark} />

          {/* Net P/L pill, green or red. Only on the Positions tab it can be tapped to open
              the detailed Net Profit/Loss screen. */}
          <MetricPill
            label={t('Net P/L')}
            value={historyLoading || (historyError && dataLength === 0) ? '--' : fmt.pnl(netProfit)}
            icon='wallet-outline'
            tone={netTone}
            T={listT}
            isDark={listIsDark}
            onPress={tab === 'Positions' ? handleNetPnlPress : undefined}
          />
        </View>
      </View>

      {/* "Trade Records" title with the number of records. */}
      {/* ── Section Header ── */}
      <View style={[styles.sectionHeader, { borderBottomColor: listT.border }]}>
        <View>
          <Text style={[styles.sectionTitle, { color: listT.text }]}>{t('Trade Records')}</Text>
          <Text style={[styles.sectionMeta, { color: listT.textMuted }]}>{dataLength} {t('records')}</Text>
        </View>
      </View>
    </>
  );
});

// One card in the list. Closed positions use their own card (below); orders, deals and balance
// rows use this general card.
/**
 * Renders a generic row for historical account operations such as deposits, withdrawals, or balance adjustments.
 */
const HistoryItemRow = memo(function HistoryItemRow({
  item,
  T: propT,
  isDark: propIsDark,
  currency,
}: {
  item: HistoryRow;
  T?: ThemeColors;
  isDark?: boolean;
  currency: string;
}) {
  // Colors to use; dark colors when none were given.
  const T = propT ?? GDark;
  const isDark = propIsDark ?? (T === GDark);
  const isClosedPosition = item.recordKind === 'closed-position';

  // A closed trade: use the closed-position card instead.
  if (isClosedPosition) {
    return <ClosedPositionRow item={item} T={T} isDark={isDark} currency={currency} />;
  }

  // Split the top text into symbol, side and size, and work out if it is a buy or a sell.
  const { symbol, side, volume } = item.parsedSymbol !== undefined
    ? { symbol: item.parsedSymbol, side: item.parsedSide ?? '', volume: item.parsedVolume ?? '' }
    : parseLine1(item.line1);
  const sideLower = side.toLowerCase().replace(',', '');
  const isBuy = sideLower.includes('buy');
  const isSell = sideLower.includes('sell');

  // Profit to show, or null when this row has none.
  const profit = typeof item.profit === 'number' ? item.profit : null;

  // Status color: green for filled, amber for expired, red for rejected, grey otherwise.
  const statusColor = item.status === 'filled' ? '#16A34A'
    : item.status === 'expired' ? '#D97706' : item.status === 'rejected' ? '#DC2626' : T.textMuted;
  const cardBg = T.glass2;

  return (
    // The card frame with border and a soft shadow (different in light and dark mode).
    <View style={[
      rStyles.rowCard,
      {
        backgroundColor: isDark ? T.glass2 : cardBg,
        borderColor: isDark ? T.border : T.borderSubtle,
      },
      !isDark && rStyles.cardShadowLight,
      isDark && rStyles.cardShadowDark,
    ]}>
      {/* Small ticket number in the top-left corner. */}
      <Text style={[rStyles.cornerId, { color: T.textMuted }]}>#{item.ticketLabel}</Text>
      <View style={rStyles.rowBody}>
        {/* Top line: symbol, side badge, size and status on the left; profit or time on the right. */}
        <View style={rStyles.rowTop}>
          <View style={rStyles.symbolLine}>
            {/* Symbol name. */}
            <Text style={[rStyles.symbolText, { color: T.text }]}>{symbol}</Text>

            {/* Side badge: blue-ish for buy, red-ish for sell, grey for anything else. */}
            {side ? (
              <View style={[
                rStyles.sideBadge,
                { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.05)' : T.glass1 },
              ]}>
                <Text style={[
                  rStyles.sideText,
                  isBuy ? { color: T.trading.buy.hover }
                    : isSell ? { color: T.trading.sell.hover }
                      : { color: T.textMuted },
                ]}>
                  {side}
                </Text>
              </View>
            ) : null}

            {/* Size (lots), when known. */}
            {volume ? <Text style={[rStyles.volumeText, { color: T.textMuted }]}>{volume}</Text> : null}

            {/* Status badge (FILLED, CANCELED, ...), when the row has a status. */}
            {item.status ? (
              <View
                style={[
                  rStyles.statusBadge,
                  {
                    backgroundColor: isDark ? 'rgba(148, 163, 184, 0.08)' : T.glass1,
                    borderColor: isDark ? 'rgba(148, 163, 184, 0.16)' : T.borderSubtle,
                  },
                ]}
              >
                <Text style={[rStyles.statusText, { color: statusColor }]}>{item.status.toUpperCase()}</Text>
              </View>
            ) : null}
          </View>

          {/* Right side. */}
          <View style={rStyles.rightCol}>
            {/* With a profit: show it with a sign, green or red, shrinking to fit. */}
            {profit !== null ? (
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit={Platform.OS !== 'ios' || Math.abs(profit) >= 1000}
                minimumFontScale={0.82}
                style={[rStyles.pnlText, { color: profit >= 0 ? T.trading.profit : T.down }]}
              >
                {profit >= 0 ? '+' : ''}{profit.toFixed(2)}
              </Text>

              // Without a profit: show just the clock time.
            ) : (
              <Text style={[rStyles.timeOnly, { color: T.textSub }]}>{shortTime(item.time)}</Text>
            )}
          </View>
        </View>

        {/* Second line: price text on the left, full time on the right. */}
        <View style={rStyles.priceRow}>
          {/* Price text with an arrow ("open → close"): draw the two prices with an arrow icon
              between them. */}
          {item.line2.includes('→') ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, maxWidth: '100%' }}>
              <Text style={[rStyles.priceTrack, { color: T.textSub }]}>{item.line2.split('→')[0].trim()}</Text>
              <Ionicons name="arrow-forward-outline" size={16} color={T.textSub} />
              <Text style={[rStyles.priceTrack, { color: T.text, fontWeight: FONT_WEIGHT.medium }]}>{item.line2.split('→')[1].trim()}</Text>
            </View>

            // Plain price text (for example "market at 1.08500").
          ) : (
            <Text style={[rStyles.priceTrack, { color: T.textSub }]}>{item.line2}</Text>
          )}
          <Text style={[rStyles.timeText, { color: T.textMuted }]}>{item.time}</Text>
        </View>

        {/* Optional comment line with a small speech-bubble icon. */}
        {/* Deal comment — shown when present (EA notes, manual reason codes, etc.) */}
        {item.note ? (
          <View style={rStyles.noteRow}>
            <Ionicons name="chatbubble-ellipses-outline" size={11} color={T.textMuted} />
            <Text style={[rStyles.noteText, { color: T.textMuted }]} numberOfLines={1}>{item.note}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
});

// Card for one closed trade. It looks like the open-trade card on the Trade screen, but shows the
// final close price and final profit instead of live values.
/**
 * Closed-position card — mirrors the open-position card on the Trade screen,
 * but renders the *final* close price and close P&L instead of streaming live values.
 */
const ClosedPositionRow = memo(function ClosedPositionRow({ item, T, isDark, currency }: { item: HistoryRow; T: ThemeColors; isDark: boolean; currency: string }) {
  // Read the values for the card. Raw values are preferred; the display text is the backup. Prices
  // that are missing become "not a number" so they show as "---".
  const symbol = item.symbolRaw ?? item.parsedSymbol ?? parseLine1(item.line1).symbol;
  const sideRaw = (item.sideRaw ?? '').toLowerCase();
  const isBuy = sideRaw === 'buy';
  const isSell = sideRaw === 'sell';
  const sideLabel = isBuy ? 'buy' : isSell ? 'sell' : sideRaw;
  const volumeNum = typeof item.volumeNum === 'number'
    ? item.volumeNum
    : Number(item.parsedVolume ?? parseLine1(item.line1).volume) || 0;
  const openPrice = typeof item.openPrice === 'number' ? item.openPrice : NaN;
  const closePrice = typeof item.closePrice === 'number' ? item.closePrice : NaN;

  // Final profit, 0 when unknown.
  const profit = typeof item.profit === 'number' ? item.profit : 0;

  return (
    // Card frame with border and shadow.
    <View
      style={[
        cpStyles.row,
        {
          backgroundColor: isDark ? T.glass2 : T.glass2,
          borderColor: T.border,
          borderLeftColor: T.border,
        },
        !isDark && cpStyles.shadowLight,
        isDark && cpStyles.shadowDark,
      ]}
    >
      {/* Small ticket number in the top-left corner. */}
      <Text style={[cpStyles.cornerId, { color: T.textMuted }]}>#{item.ticketLabel}</Text>

      <View style={cpStyles.body}>
        {/* Top line: symbol, side badge and size on the left, profit on the right. */}
        <View style={cpStyles.headerRow}>
          <View style={cpStyles.symbolLine}>
            {/* Symbol name (any "/" removed, for example EUR/USD becomes EURUSD). */}
            <Text style={[cpStyles.symbol, { color: T.text }]}>{fmt.symbol(symbol)}</Text>

            {/* Side badge with a blue tint for buy and a red tint for sell. */}
            {sideLabel ? (
              <View
                style={[
                  cpStyles.sideBadge,
                  isBuy
                    ? { backgroundColor: 'rgba(37,99,235,0.15)' }
                    : isSell
                      ? { backgroundColor: 'rgba(220,38,38,0.12)' }
                      : { backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : T.glass1 },
                ]}
              >
                {/* Side text, colored like the buy and sell buttons. */}
                <Text
                  style={[
                    cpStyles.sideText,
                    { color: isBuy ? T.trading.buy.hover : isSell ? T.trading.sell.hover : T.textMuted },
                  ]}
                >
                  {sideLabel}
                </Text>
              </View>
            ) : null}

            {/* Size in lots with two decimals. */}
            <Text style={[cpStyles.volume, { color: T.textMuted }]}>{volumeNum.toFixed(2)}</Text>
          </View>

          {/* Final profit with sign and currency, green or red, shrinking to fit. */}
          <View style={cpStyles.rightCol}>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit={Platform.OS !== 'ios' || Math.abs(profit) >= 1000}
              minimumFontScale={0.82}
              style={[cpStyles.pnl, { color: profit >= 0 ? T.trading.profit : T.trading.loss }]}
            >
              {fmt.pnlPrecise(profit)} {currency}
            </Text>
          </View>
        </View>

        {/* Second line: open price → close price on the left, close time on the right. */}
        <View style={cpStyles.priceRow}>
          <View style={cpStyles.priceLeft}>
            <Text style={[cpStyles.price, { color: T.textSub }]}>
              {Number.isFinite(openPrice) ? formatBackendPrice(openPrice) : '---'}
            </Text>
            <Ionicons name="arrow-forward-outline" size={16} color={T.textSub} style={cpStyles.arrow} />
            <Text style={[cpStyles.price, { color: T.textSub }]}>
              {Number.isFinite(closePrice) ? formatBackendPrice(closePrice) : '---'}
            </Text>
          </View>

          {/* Close time, with extra space between the date and the clock time. */}
          <Text style={[cpStyles.dateRight, { color: T.textSub }]}>
            {item.time.replace(' ', '   ')}
          </Text>
        </View>

        {/* Optional comment line. */}
        {item.note ? (
          <View style={cpStyles.noteRow}>
            <Ionicons name="chatbubble-ellipses-outline" size={11} color={T.textMuted} />
            <Text style={[cpStyles.noteText, { color: T.textMuted }]} numberOfLines={1}>{item.note}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
});

// A small box in the metrics row: icon and label on top, value below, colored by its tone. When it
// has a tap action it is drawn as a button; otherwise as a plain box.
/**
 * Reusable UI component displaying a small colored badge or pill with a specific metric value (e.g., profit/loss amount).
 */
const MetricPill = memo(function MetricPill({
  label, value, icon, tone, T, isDark, onPress,
}: {
  label: string; value: string;
  icon: keyof typeof Ionicons.glyphMap;
  tone: Tone; T: ThemeColors; isDark: boolean;
  onPress?: () => void;
}) {
  const cardBg = T.glass1;

  // Tappable version.
  if (onPress) {
    return (
      <FastPressable
        style={[mpS.metricPill, { borderColor: isDark ? T.border : 'transparent', backgroundColor: isDark ? cardBg : T.glass1 }]}
        onPress={onPress}
        latencyLabel={`history.metric.${label}`}
      >
        {/* Icon and label; the label shrinks to fit on one line. */}
        <View style={mpS.metricTop}>
          <Ionicons name={icon} size={12} color={T.textSub} />
          <Text
            style={[mpS.metricLabel, { color: T.textSub }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
          >
            {label}
          </Text>
        </View>

        {/* The value: green for positive, red for negative, normal color otherwise. */}
        <Text
          style={[
            mpS.metricValue,
            { color: T.text },
            tone === 'positive' && { color: T.trading.profit },
            tone === 'negative' && { color: T.down },
          ]}
        >
          {value}
        </Text>
      </FastPressable>
    );
  }

  // Plain (not tappable) version with the same content.
  return (
    <View style={[mpS.metricPill, { borderColor: isDark ? T.border : 'transparent', backgroundColor: isDark ? cardBg : T.glass1 }]}>
      <View style={mpS.metricTop}>
        <Ionicons name={icon} size={12} color={T.textSub} />
        <Text
          style={[mpS.metricLabel, { color: T.textSub }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
        >
          {label}
        </Text>
      </View>
      <Text
        style={[
          mpS.metricValue,
          { color: T.text },
          tone === 'positive' && { color: T.trading.profit },
          tone === 'negative' && { color: T.down },
        ]}
      >
        {value}
      </Text>
    </View>
  );
});

// Splits a row's top text ("EURUSD buy 0.10") into symbol, side and size. The size is only
// returned when it is a real number, written with two decimals.
function parseLine1(line1: string) {
  const parts = line1.trim().split(/\s+/);
  const symbol = parts[0] ?? line1;
  const sideRaw = parts[1] ?? '';
  const volumeRaw = parts[2] ?? '';
  const side = sideRaw.trim();
  const hasVolume = volumeRaw.trim() !== '' && Number.isFinite(Number(volumeRaw));
  const volume = hasVolume ? Number(volumeRaw).toFixed(2) : '';

  return { symbol, side, volume };
}

// From "date time" text, keeps only the time part (or the whole text if there is no space).
function shortTime(input: string) {
  const parts = input.split(' ');
  return parts[1] ?? input;
}

// Returns the rows in the chosen order. The original list is not changed.
function sortHistoryRows<Row extends HistoryRow>(rows: Row[], sortBy: SortBy) {
  const sorted = [...rows];

  // "Default" keeps the order the server sent.
  if (sortBy === 'Default') return sorted;
  sorted.sort((a, b) => {
    // Symbol: A to Z.
    if (sortBy === 'Symbol') {
      return (a.parsedSymbol ?? parseLine1(a.line1).symbol).localeCompare(b.parsedSymbol ?? parseLine1(b.line1).symbol);
    }

    // Ticket: smallest number first ("numeric" makes 9 come before 10).
    if (sortBy === 'Ticket') return a.ticketLabel.localeCompare(b.ticketLabel, undefined, { numeric: true });

    // Type: buy before sell (alphabetical side).
    if (sortBy === 'Type') {
      return (a.parsedSide ?? parseLine1(a.line1).side).localeCompare(b.parsedSide ?? parseLine1(b.line1).side);
    }

    // Volume: biggest size first.
    if (sortBy === 'Volume') {
      const av = Number(a.parsedVolume ?? parseLine1(a.line1).volume) || 0;
      const bv = Number(b.parsedVolume ?? parseLine1(b.line1).volume) || 0;
      return bv - av;
    }

    // Open time and close time: newest first. The time text sorts correctly as text.
    if (sortBy === 'Open Time') return (b.openTime ?? b.time).localeCompare(a.openTime ?? a.time);
    if (sortBy === 'Close Time') return (b.closeTime ?? b.time).localeCompare(a.closeTime ?? a.time);

    // Profit: highest first; rows without profit go to the end.
    if (sortBy === 'Profit') return (b.profit ?? Number.NEGATIVE_INFINITY) - (a.profit ?? Number.NEGATIVE_INFINITY);

    return 0;
  });

  return sorted;
}

/* ─── Static layout-only stylesheets ──────────────────────────────────────── */

// Styles of the general card (orders, deals, balance rows).
const rStyles = StyleSheet.create({
  // Card frame, plus light and dark shadows.
  rowCard: {
    marginHorizontal: spacing.md, marginTop: spacing.sm,
    paddingTop: 18, paddingBottom: 10, paddingHorizontal: spacing.md,
    borderRadius: 16, borderWidth: 1,
  },

  cardShadowLight: Platform.OS === 'ios'
    ? {}
    : { shadowColor: '#0F172A', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.03, shadowRadius: 10, elevation: 1 },
  cardShadowDark: Platform.OS === 'ios'
    ? {}
    : {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.08,
        shadowRadius: 16,
        elevation: 4,
      },

  // Card content: corner ticket, top line, symbol, badges, size, status and the right column.
  // "tabular-nums" gives all digits the same width so numbers line up.
  cornerId: { position: 'absolute', top: 4, left: 8, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'], letterSpacing: 0 },
  rowBody: { width: '100%' },
  rowTop: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between', alignItems: 'flex-start' },
  symbolLine: { flexDirection: 'row', alignItems: 'center', gap: 6, flexGrow: 1, flexShrink: 1, flexBasis: 140, flexWrap: 'wrap', minWidth: 0 },
  symbolText: { fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, textTransform: 'uppercase', letterSpacing: 0, flexShrink: 1 },
  sideBadge: { borderRadius: 3, paddingHorizontal: 6, paddingVertical: 2 },
  sideText: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, textTransform: 'lowercase', letterSpacing: 0 },
  volumeText: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium },
  statusBadge: { borderRadius: 3, borderWidth: 1, paddingHorizontal: 6, paddingVertical: 2 },
  statusText: { fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, textTransform: 'uppercase', letterSpacing: 0 },
  rightCol: { alignItems: 'flex-end', justifyContent: 'flex-start', marginLeft: 'auto', maxWidth: '100%', flexShrink: 1 },

  // Profit, price line and time texts.
  pnlText: { maxWidth: '100%', textAlign: 'right', fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'] },
  priceRow: { marginTop: 10, flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center', justifyContent: 'space-between' },
  priceTrack: { maxWidth: '100%', flexShrink: 1, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'] },
  timeText: { maxWidth: '100%', marginLeft: 'auto', fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular, textAlign: 'right', fontVariant: ['tabular-nums'] },
  timeOnly: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'] },

  // The optional comment line.
  /** Deal comment row — only rendered when a non-empty comment exists on the deal */
  noteRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6 },
  noteText: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular, flex: 1 },
});

// Styles of the closed-position card.
/* Closed-position card — visually mirrors TradePositionRow so the user sees the
 * same shape as live open positions, with close price + close time + final P&L. */
const cpStyles = StyleSheet.create({
  // Card frame, plus light and dark shadows.
  row: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    paddingTop: 18,
    paddingBottom: 10,
    paddingHorizontal: spacing.md,
    borderRadius: 16,
    borderWidth: 1,
  },

  shadowLight: Platform.OS === 'ios'
    ? {}
    : { shadowColor: '#64748B', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 1 },
  shadowDark: Platform.OS === 'ios'
    ? {}
    : { shadowColor: '#000000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.08, shadowRadius: 16, elevation: 4 },

  // Card content: top line, symbol, side badge, size, profit, price line, arrow, close time,
  // corner ticket and comment line.
  body: { width: '100%' },
  headerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between', alignItems: 'flex-start' },
  symbolLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0 },
  symbol: { flexShrink: 1, maxWidth: '100%', fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, textTransform: 'uppercase', letterSpacing: 0 },
  sideBadge: { borderRadius: 3, paddingHorizontal: 6, paddingVertical: 2 },
  sideText: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, textTransform: 'lowercase', letterSpacing: 0 },
  volume: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium },
  pnl: { maxWidth: '100%', textAlign: 'right', fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, letterSpacing: 0, fontVariant: ['tabular-nums'] },
  priceRow: { marginTop: 10, flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center', justifyContent: 'space-between' },
  priceLeft: { flexDirection: 'row', flexWrap: 'wrap', maxWidth: '100%', alignItems: 'center', gap: 3 },
  price: { flexShrink: 1, maxWidth: '100%', fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'] },
  arrow: { marginHorizontal: 4 },
  dateRight: { maxWidth: '100%', marginLeft: 'auto', fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular, textAlign: 'right', fontVariant: ['tabular-nums'] },
  rightCol: { alignItems: 'flex-end', justifyContent: 'flex-start', marginLeft: 'auto', maxWidth: '100%', flexShrink: 1 },
  cornerId: { position: 'absolute', top: 4, left: 8, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'], letterSpacing: 0 },
  noteRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6 },
  noteText: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular, flex: 1 },
});

// Styles of the metric pills: the box, the icon-and-label line, the label and the value.
const mpS = StyleSheet.create({
  metricPill: { flexGrow: 1, flexShrink: 1, flexBasis: 130, minWidth: 0, minHeight: 52, borderRadius: 10, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 6, alignItems: 'center', justifyContent: 'center' },
  metricTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 4, paddingHorizontal: 2 },
  metricLabel: { marginLeft: 6, flexShrink: 1, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, textTransform: 'uppercase', letterSpacing: 0 },
  metricValue: { fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.medium, textAlign: 'center', fontVariant: ['tabular-nums'] },
});

// Builds the screen styles that depend on the theme colors.
function createHistoryStyles(T: ThemeColors, isDark: boolean) {
  const cardBg = T.glass2;

  // Background of the balance card and the details grid.
  const accountSummaryCardBg = isDark ? '#1E1E1E' : cardBg; // Matches the app dark card tone.

  return StyleSheet.create({
    // Clip the details bleed so expanding the grid cannot cover the balance.
    list: { flex: 1, overflow: 'hidden', zIndex: 0 },

    // Space under the last row (extra iOS room clears the floating Liquid Glass tab bar).
    listContent: { paddingBottom: Platform?.OS === 'ios' ? 116 : 32 },
    headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12 },
    menuBtn: { width: 40, height: 40, borderRadius: 10, backgroundColor: T.glass1, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: T.border },

    // "Account Summary" title.
    accountSummaryHeading: { color: T.text, fontSize: FONT_SIZE.title, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0, marginTop: 4, marginHorizontal: spacing.md, marginBottom: 8 },

    // The balance card, kept above the details grid when they overlap.
    summaryBlock: {
      marginTop: spacing.md, marginHorizontal: spacing.md, borderRadius: 16,
      backgroundColor: accountSummaryCardBg, borderWidth: 1, borderColor: T.border,
      shadowColor: isDark ? '#000000' : '#64748B',
      shadowOffset: { width: 0, height: isDark ? 4 : 2 },
      shadowOpacity: Platform.OS === 'ios' ? 0 : (isDark ? 0.08 : 0.06),
      shadowRadius: Platform.OS === 'ios' ? 0 : (isDark ? 16 : 8), elevation: isDark ? 5 : 2,
      zIndex: 1, // Keep the balance above the scrolling details in both themes.
      overflow: 'hidden',
    },

    // Inside the balance card: label on the left, amount and currency on the right.
    summaryTop: { minHeight: 52, paddingHorizontal: 12, paddingVertical: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'transparent', gap: 12 },
    summaryLabel: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0, textTransform: 'uppercase', marginTop: 1 },
    summaryBalanceInline: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'flex-end',
      gap: 4,
    },

    summaryBalanceValue: { minWidth: 0, flexShrink: 1, fontSize: FONT_SIZE.hero, fontWeight: FONT_WEIGHT.bold, letterSpacing: 0, lineHeight: 30, marginTop: 1, fontVariant: ['tabular-nums'] },
    balanceQuickCurrency: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, flexShrink: 0 },

    /** Applied to the pinned balance card only while the details grid is expanded.
     *  It squares off the bottom edge and recolors it to the old in-card divider, so
     *  the balance card and the scrolling grid below still read as the single card
     *  they were before the grid moved into the FlatList header. */
    summaryBlockFused: {
      borderBottomLeftRadius: 0, borderBottomRightRadius: 0,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : T.borderSubtle,
    },

    // The details grid card (see the note above about the pull-up trick).
    /** Summary details card — same shell as `summaryBlock`, but it lives inside the
     *  FlatList header so it scrolls away under the pinned balance header. It sits
     *  flush with squared-off top corners and no top edge, so it visually continues
     *  the balance card above it. The negative top margin plus matching top padding
     *  hides a bleed of card background above the clip boundary — see
     *  SUMMARY_DETAILS_OVERSCROLL_BLEED — which keeps a fast fling from opening a
     *  hairline seam between the two halves. */
    summaryDetailsCard: {
      marginTop: -SUMMARY_DETAILS_OVERSCROLL_BLEED,
      paddingTop: SUMMARY_DETAILS_OVERSCROLL_BLEED,
      marginHorizontal: spacing.md, borderRadius: 16,
      backgroundColor: accountSummaryCardBg, borderWidth: 1, borderColor: T.border,
      borderTopWidth: 0, borderTopLeftRadius: 0, borderTopRightRadius: 0,
      shadowColor: isDark ? '#000000' : '#64748B',
      shadowOffset: { width: 0, height: isDark ? 4 : 2 },
      shadowOpacity: Platform.OS === 'ios' ? 0 : (isDark ? 0.08 : 0.06),
      shadowRadius: Platform.OS === 'ios' ? 0 : (isDark ? 16 : 8), elevation: isDark ? 4 : 1,
      overflow: 'hidden',
    },

    // When the balance scrolls with the list, the pull-up trick is not needed.
    summaryDetailsCardScrolling: { marginTop: 0, paddingTop: 0 },

    // Rows, columns, labels and values of the details grid.
    gridRow: { flexDirection: 'row' },
    gridCol: { flex: 1, minWidth: 0, flexWrap: 'wrap', gap: 4, paddingVertical: 10, paddingHorizontal: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    gridLabel: { maxWidth: '100%', flexShrink: 1, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium },
    gridValue: { maxWidth: '100%', flexShrink: 1, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'], letterSpacing: 0 },

    // The controls card.
    topBlock: {
      marginTop: spacing.lg, marginHorizontal: spacing.md, borderRadius: 16,
      borderWidth: 1, borderColor: T.border,
      backgroundColor: isDark ? T.glass2 : cardBg, padding: 6, paddingBottom: 8,
      shadowColor: isDark ? '#000000' : '#64748B',
      shadowOffset: { width: 0, height: isDark ? 4 : 2 },
      shadowOpacity: Platform.OS === 'ios' ? 0 : (isDark ? 0.08 : 0.06),
      shadowRadius: Platform.OS === 'ios' ? 0 : (isDark ? 16 : 8), elevation: isDark ? 4 : 1,
    },

    // Top line of the controls card, the two icon buttons and the tab switch with its buttons.
    topControlsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
    iconButton: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
    segment: { flex: 1, minWidth: 0, flexDirection: 'row', borderRadius: 8, overflow: 'hidden', borderWidth: 0.5, borderColor: T.border, backgroundColor: T.glass1 },
    segmentButton: { flex: 1, minWidth: 0, minHeight: 36, paddingVertical: 8, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
    segmentButtonWide: { flex: 1.45 },
    segmentButtonActive: { backgroundColor: isDark ? T.glass3 : T.glass2, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: isDark ? 0 : 0.05, shadowRadius: 2, elevation: 1 },
    segmentText: { fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium, textAlign: 'center' },

    // Metric pills row (it wraps to two lines on narrow screens).
    metricsRow: { marginTop: 14, flexDirection: 'row', flexWrap: 'wrap', gap: 8 },

    // "Trade Records" title area, and the empty-list text.
    sectionHeader: { marginTop: spacing.lg, marginHorizontal: spacing.md, paddingVertical: 8, paddingHorizontal: 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1 },
    sectionTitle: { fontSize: FONT_SIZE.title, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: 0 },
    sectionMeta: { marginTop: 2, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular },
    emptyText: { marginTop: spacing.lg, textAlign: 'center', fontSize: FONT_SIZE.md },
  });
}

// Ready-made styles for the normal dark and light themes, built once when the app loads.
const DARK_HISTORY_STYLES = createHistoryStyles(GDark, true);
const LIGHT_HISTORY_STYLES = createHistoryStyles(GLight, false);

// Returns the ready-made styles for the normal themes, or builds new ones for any other colors.
function makeStyles(T: ThemeColors, isDark: boolean) {
  if (T === GDark && isDark) return DARK_HISTORY_STYLES;
  if (T === GLight && !isDark) return LIGHT_HISTORY_STYLES;
  return createHistoryStyles(T, isDark);
}
