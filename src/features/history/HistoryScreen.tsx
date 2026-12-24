// =============================================================================
// FILE: HistoryScreen.tsx
//
// What this file does:
// The History tab: the list of the user's past trading activity for the chosen period.
//
// What the user sees and can do (top to bottom):
// - "Account Summary" with the balance. Tapping it opens or closes a details grid: account id,
//   deposit, closed P/L and commission on Android (iPhone omits closed P/L and lists account id,
//   deposit and commission). On iPhone the chosen date range is the summary line
//   under those details. On Android the grid still includes Range, and tapping it opens the filter.
// - A controls card: a Sort button, four tabs (Orders, Positions, Deals, Deals & Orders) and a
//   clock button that opens the date filter. Under them, small pills: Range, Win Rate (or Filled
//   for orders), number of Trades and Net P/L. On iPhone these are plain name-and-value lines,
//   like the Trade screen, and Win Rate is not shown. Android keeps Win Rate.
// - On iPhone the list has the same "Positions" band as the Trade screen (the name of the
//   chosen records, and "..." on the right), and each row is laid out like a Trade position.
//   Android keeps the "Trade Records" title and one card per record.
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
import Ionicons from '@expo/vector-icons/Ionicons';
import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import { useIsFocused } from '@react-navigation/native';
import { router } from 'expo-router';
import { memo, startTransition, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Animated, FlatList, Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../ui/components/Screen';
import { AppHeader } from '../../ui/components/AppHeader';
import { FastPressable } from '../../ui/components/FastPressable';

// The iPhone look of the account details: a plain vertical list instead of the two-column grid.
import { HistoryIosDetailsList } from './HistoryIosDetails';

// The iPhone look of the controls: the date filter on the right of the "History" title.
import { HISTORY_IOS_HEADER_ACTIONS_WIDTH, HistoryIosHeaderActions } from './HistoryIosHeaderActions';
import { useUserPreferences } from '../../state/userPreferences';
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
import {
  filterClosedRecordsByDateRange,
  filterOrderRecordsByDateRange,
  resolveClosedRecordTimeMs,
  resolveEffectiveHistoryDateRange,
  resolveOrderRecordTimeMs,
} from './historyDateRange';
import { deriveClosedPositionsFromDeals, mergeClosedPositionSources } from './derivedClosedPositions';
import { formatHistoryListKey } from './historyRowKeys';
import { classifyHistoryRecord, recordKindMatchesHistoryTab, type HistoryRecordKind } from './historyRecordKind';
import {
  computeHistoryViewportConfig,
  computeNextLazyVisibleCount,
  shouldAdvanceLazyBatch,
  sliceVisibleHistoryRows,
} from './historyViewportLazy';
import {
  calculateClosedPositionsMoneyTotals,
  calculateDepositFromBalanceOperations,
  resolveClosedPositionNetProfit,
  resolveDealBalanceOperation,
} from './historyMoney';
import { spacing, FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, LINE_HEIGHT, TABULAR_NUMS, TEXT_METRICS, TYPE } from '../../ui/theme/index';
import { useTheme } from '../../ui/theme/useTheme';
import { GDark, GLight, ThemeColors } from '../../ui/theme/glass';
import { fmt } from '../../utils/format';
import { formatBackendPrice } from '../../utils/backendPrice';
import { formatBrokerTime, getActiveBrokerTimezoneOffsetSeconds } from '../../utils/brokerTime';
import { useTranslation } from '../../i18n/useTranslation';
import { useShallow } from 'zustand/shallow';
import { runImmediateAction } from '../../utils/actionLatency';
import { calculateWinRatePercentFromCounts } from '../../utils/winRate';
import { formatLivePositionPnl } from '../trade/livePositionMetrics';
import { showHistoryFilterHost } from './historyFilterHostController';
import { useResponsiveLayout } from '../../ui/layout/useResponsiveLayout';
import { shouldScrollTradingSummary } from '../trade/summaryViewport';
import { useIosScrollPauseHandlers } from '../../utils/iosScrollPauseState';
import { registerMemoryPressureListener } from '../../utils/memoryPressure';
import {
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../utils/devicePerformanceTier';

// The four list tabs, and the sort choices offered in the "Sort By" sheet.
type Tab = 'Positions' | 'Orders' | 'Deals' | 'Deals & Orders';

type SortBy = 'Ticket' | 'Volume' | 'Open Time' | 'Close Time' | 'Profit';

// One row of the list, already turned into display text. "line1" holds symbol, side and size;
// "line2" holds the price text; times are ready-made text. "profit" is null for rows that have no
// profit (orders, deposits). The last group of fields is only filled for closed positions, for
// their own card layout.
type HistoryRow = {
  id: string;
  listKey: string;
  ticketLabel: string;
  line1: string;
  line2: string;
  time: string;
  timeMs?: number | null;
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

  /** Precomputed display strings so FlatList cells do zero formatting work while scrolling. */
  displaySymbol?: string;
  displayLots?: string;
  displayOpenPrice?: string;
  displayClosePrice?: string;
  displayTimeWide?: string;
  displayShortTime?: string;
};

// Color mood of a metric pill: green (positive), red (negative) or plain (neutral).
type Tone = 'positive' | 'negative' | 'neutral';

// Tab order on screen, and the order of the sort choices.
const TABS: Tab[] = ['Orders', 'Positions', 'Deals', 'Deals & Orders'];

// The plain mobile look of this screen (enabled on both iOS and Android; Web keeps the card fallback):
// - No card surfaces: the balance row, the controls block and the rows are drawn straight on the
//   app background, with no shadows/elevation and no lines between the rows.
// - The account details (Account ID, Deposit, Commission — without Closed P/L) are a plain vertical list, one item
//   per line like the account rows of the Trade screen, instead of a two-column grid.
// - One icon sits on the right of the "History" title: the History filter. Sort By is the "..."
//   on the list band. That sheet also offers Orders, Positions and Deals, and choosing one shows
//   only that kind of record.
//   The row with the four tabs is not drawn, and the "Account Summary" title above the Balance
//   row is hidden.
// - A row has no "FILLED" or "CLOSED" tag and no "Close #1234567" comment line (see the two
//   helpers below).
const HISTORY_IOS_PLAIN = Platform.OS === 'ios' || Platform.OS === 'android';

// iPhone look: Orders, Positions and Deals live in the Sort By sheet. "Deals & Orders" is not
// offered on iPhone; Android keeps all four tabs (TABS above).
const HISTORY_IOS_TABS: Tab[] = ['Orders', 'Positions', 'Deals'];

// iPhone look: the status tags that are not drawn on a row. "Filled" and "closed" are the normal
// outcome of an order, so the tag says nothing new. An order that was canceled, rejected or
// expired keeps its tag, because without it the row would look like a completed order.
const HISTORY_IOS_HIDDEN_STATUSES = new Set(['filled', 'closed', 'close']);

// True when a row's status tag should be drawn. Android always draws it.
function shouldShowHistoryStatus(status: string | undefined): status is string {
  if (!status) return false;
  return !(HISTORY_IOS_PLAIN && HISTORY_IOS_HIDDEN_STATUSES.has(status.trim().toLowerCase()));
}

// The comment the broker writes on a closing order by itself, such as "Close #1234567".
const HISTORY_CLOSE_TICKET_NOTE = /^\s*\[?\s*clos(?:e|ed|ing)\b[^#]*#\s*\d+/i;

// Auto-generated bulk-close marker written on batch-closed positions (e.g. "bulk close",
// "[bulk close]", "bulk_close", "bulk close all/profitable/losing"). Hidden on both iOS
// and Android so History rows stay crisp while real user/EA comments remain visible.
const HISTORY_BULK_CLOSE_NOTE =
  /^\s*\[?\s*bulk[\s_-]+clos(?:e|ed|ing)(?:\s+(?:all|buy|sell|profitable|losing|positions?))?\s*\]?\s*$/i;

// True when a row's comment line should be drawn. Auto-generated "bulk close" notes are
// hidden on both iOS and Android; on iPhone the automatic "Close #number" comment is also
// left out. Any other comment (a note typed by the user, a robot's name) still shows.
function shouldShowHistoryNote(note: string | undefined): note is string {
  if (!note) return false;
  if (HISTORY_BULK_CLOSE_NOTE.test(note)) return false;
  return !(HISTORY_IOS_PLAIN && HISTORY_CLOSE_TICKET_NOTE.test(note));
}
const SORT_OPTIONS: SortBy[] = ['Ticket', 'Volume', 'Open Time', 'Close Time', 'Profit'];

// Stable style reference for the dark-mode root Screen container so non-body re-renders
// never allocate a fresh style object on every render.
const DARK_HISTORY_SCREEN_STYLE = { backgroundColor: '#121212' } as const;

// Tiny cached style maps for fluid horizontal padding values (integer range [spacing.md, spacing.md + 12])
// so virtualized History rows avoid per-render style object allocations.
const plainRowPaddingStyleCache = new Map<number, { readonly paddingHorizontal: number }>();
function getPlainRowPaddingStyle(paddingHorizontal: number): { readonly paddingHorizontal: number } {
  let cached = plainRowPaddingStyleCache.get(paddingHorizontal);
  if (!cached) {
    cached = Object.freeze({ paddingHorizontal });
    plainRowPaddingStyleCache.set(paddingHorizontal, cached);
  }
  return cached;
}

const plainRecordBandPaddingStyleCache = new Map<number, { readonly paddingLeft: number }>();
function getPlainRecordBandPaddingStyle(paddingLeft: number): { readonly paddingLeft: number } {
  let cached = plainRecordBandPaddingStyleCache.get(paddingLeft);
  if (!cached) {
    cached = Object.freeze({ paddingLeft });
    plainRecordBandPaddingStyleCache.set(paddingLeft, cached);
  }
  return cached;
}

// Shared empty lists. Using the same empty list every time stops calculations below from running
// again just because a new empty list was made.
const EMPTY_CLOSED_POSITIONS: ClosedPosition[] = [];
const EMPTY_DEALS: Deal[] = [];
const EMPTY_ORDERS: LoginOrder[] = [];

// Tells the list which key belongs to each row (keys come from the row key helper).
const historyRowKey = (item: { listKey: string }) => item.listKey;

// Deterministic plain-mode row height matching `rowCardPlain` / `rowPlain` + `HistoryTradeLikeBody`:
// paddingTop (10) + symbolPlain lineHeight (20) + leftColPlain gap (3) + pricePlain lineHeight (LINE_HEIGHT.md = 18) + paddingBottom (10) = 61px.
const HISTORY_PLAIN_ROW_HEIGHT = 10 + 20 + 3 + LINE_HEIGHT.md + 10;
const getPlainHistoryItemLayout = (
  _data: ArrayLike<HistoryRow> | null | undefined,
  index: number,
) => ({
  length: HISTORY_PLAIN_ROW_HEIGHT,
  offset: HISTORY_PLAIN_ROW_HEIGHT * index,
  index,
});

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

// Frame-0 height estimate for the iOS sticky Account Summary + Balance overlay
// (iPhone: the Account Summary title is hidden, and the balance row starts 4px under the
// header, the same as Trade. `summaryBlock` marginTop 4 + minHeight 22 + paddingBottom 5 = 31.)
// Refined immediately by `onLayout`.
const HISTORY_IOS_STICKY_HERO_DEFAULT_HEIGHT = 31;

// A bounded memory of times already turned into text, keyed by active broker timezone offset
// so switching brokers with different timezones never serves stale formatted times and scrolling
// 1,000-5,000 rows stays cache-hit hot (still cleared on Android blur and memory pressure).
const MAX_FORMATTED_TIME_CACHE_ENTRIES = 2500;
const formattedBrokerTimeCache = new Map<string, string>();

registerMemoryPressureListener((reason) => {
  if (
    reason === 'memoryWarning' ||
    reason === 'manual' ||
    reason === 'background' ||
    (reason as string) === 'tradeClose' ||
    (reason as string) === 'tradeBurst'
  ) {
    formattedBrokerTimeCache.clear();
  }
});

// Turns a time into broker-time text (for example "2024-05-08 14:02:00"). Returns "--" for missing
// or broken times, and never throws.
function safeTimeStr(timestamp?: number | string | Date): string {
  // No time at all.
  if (timestamp === undefined || timestamp === null || timestamp === '') return '--';

  // A broken number (for example "not a number").
  if (typeof timestamp === 'number' && !Number.isFinite(timestamp)) return '--';

  const cacheKey =
    typeof timestamp === 'number' || typeof timestamp === 'string'
      ? `${getActiveBrokerTimezoneOffsetSeconds()}:${timestamp}`
      : null;

  // Already formatted before: reuse the saved text.
  if (cacheKey !== null) {
    const cached = formattedBrokerTimeCache.get(cacheKey);
    if (cached !== undefined) return cached;
  }

  try {
    // Format it, then save the result for next time using FIFO eviction at cap so active rows stay warm.
    const formatted = formatBrokerTime(timestamp);
    if (cacheKey !== null) {
      if (formattedBrokerTimeCache.size >= MAX_FORMATTED_TIME_CACHE_ENTRIES) {
        const oldestKey = formattedBrokerTimeCache.keys().next().value;
        if (oldestKey !== undefined) {
          formattedBrokerTimeCache.delete(oldestKey);
        }
      }

      formattedBrokerTimeCache.set(cacheKey, formatted);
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

// Hoisted field-name probe arrays so mapping thousands of records allocates zero key-array literals.
const CLOSED_SIDE_KEYS = ['side', 'type', 'order_type', 'action', 'cmd'] as const;
const CLOSED_SYMBOL_KEYS = ['symbol', 'Symbol', 'instrument', 'name'] as const;
const CLOSED_VOLUME_KEYS = ['volume', 'lots', 'lot', 'volume_closed', 'volumeClosed'] as const;
const CLOSED_OPEN_PRICE_KEYS = ['price_open', 'priceOpen', 'open_price', 'openPrice', 'open'] as const;
const CLOSED_CLOSE_PRICE_KEYS = ['price_close', 'priceClose', 'close_price', 'closePrice', 'close'] as const;
const CLOSED_FALLBACK_PRICE_KEYS = ['price_current', 'priceCurrent', 'current_price', 'currentPrice', 'price'] as const;
const CLOSED_OPEN_TIME_KEYS = ['time_create', 'timeCreate', 'open_time', 'openTime', 'time_open', 'timeOpen', 'created_at'] as const;
const CLOSED_CLOSE_TIME_KEYS = ['time_close', 'timeClose', 'close_time', 'closeTime', 'time_done', 'timeDone', 'closed_at', 'time'] as const;
const CLOSED_UPDATE_TIME_KEYS = ['time_update', 'timeUpdate', 'updated_at'] as const;
const CLOSED_NOTE_KEYS = ['comment', 'reason', 'description'] as const;
const TICKET_LABEL_KEYS = ['ticket', 'position_ticket', 'order_ticket', 'id'] as const;

// Returns the first real number found under any of the given field names. Servers have used
// different field names, so several are tried in order.
function pickFiniteNumber(source: Record<string, unknown>, keys: readonly string[]): number | undefined {
  for (let i = 0; i < keys.length; i += 1) {
    const value = toFiniteNumber(source[keys[i]]);
    if (value !== undefined) {
      return value;
    }
  }

  return undefined;
}

// Returns the first non-empty text (or number turned into text) found under the given field names.
function pickTrimmedString(source: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (let i = 0; i < keys.length; i += 1) {
    const value = source[keys[i]];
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
function pickHistoryTime(source: Record<string, unknown>, keys: readonly string[]): number | string | undefined {
  for (let i = 0; i < keys.length; i += 1) {
    const value = source[keys[i]];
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
  const side = pickTrimmedString(source, CLOSED_SIDE_KEYS) ?? fallback ?? '';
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
  for (let i = 0; i < TICKET_LABEL_KEYS.length; i += 1) {
    const value = source[TICKET_LABEL_KEYS[i]];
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
  const timeStr = safeTimeStr(displayTime);
  const statusStr = String(o.status).toLowerCase();
  const noteStr = o.comment?.trim() || undefined;
  return {
    ...identity,
    listKey: formatHistoryListKey(identity.id, 0),
    line1,
    parsedSymbol: parsed.symbol,
    parsedSide: parsed.side,
    parsedVolume: parsed.volume,
    line2: `${o.type ?? 'market'} at ${formatBackendPrice(o.price_open ?? 0)}`,
    time: timeStr,
    timeMs: resolveOrderRecordTimeMs(o),
    openTime: safeTimeStr(o.time_setup ?? displayTime),
    closeTime: safeTimeStr(o.time_done ?? displayTime),
    status: statusStr,
    recordKind: 'order',
    profit: null,
    note: noteStr,
    displayShortTime: shortTime(timeStr),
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
    const noteStr = d.comment?.trim() || undefined;
    return {
      ...identity,
      listKey: formatHistoryListKey(identity.id, 0),
      line1: label,
      parsedSymbol: label,
      parsedSide: '',
      parsedVolume: '',
      line2: `${fmt.pnlPrecise(balanceOperation.amount)} balance operation`,
      time: dealTimeStr,
      timeMs: resolveClosedRecordTimeMs(d),
      openTime: dealTimeStr,
      closeTime: dealTimeStr,
      profit: null,
      recordKind: 'deal',
      note: noteStr,
      displayShortTime: shortTime(dealTimeStr),
    };
  }

  // A normal trade deal: buy or sell, and whether it opened ("in"), closed ("out"), or reversed ("in/out").
  const direction = d.action === 'deal_buy' ? 'buy' : 'sell';
  const entry = d.entry === 'entry_in' ? 'in' : d.entry === 'entry_inout' ? 'in/out' : 'out';
  const timeStr = safeTimeStr(d.time);

  // Use symbol-aware decimal places: JPY pairs → 3 dp, all others → 5 dp

  // Add up the costs of this deal.
  // Net profit includes swap, commission, and fee (all are real P&L costs).
  // entry_in deals (opening a position) typically have 0 profit but non-zero
  // commission/fee — we show those as a cost by including them. entry_out and
  // entry_inout deals realize P&L on the closed exposure.
  const netCosts = (d.swap || 0) + (d.commission || 0) + (d.fee || 0);

  // Closing and netting-reversal deals realize profit; pure opening deals show no profit.
  const netProfit = d.entry === 'entry_out' || d.entry === 'entry_inout' ? d.profit + netCosts : null;
  const identity = buildHistoryRowIdentity('hd', source, [d.symbol, d.action, d.entry, d.time, d.volume]);

  // Row text: "EURUSD buy,in" on top and "size at price" below.
  const line1 = `${d.symbol} ${direction},${entry}`;
  const parsed = parseLine1(line1);
  const noteStr = d.comment?.trim() || undefined;
  return {
    ...identity,
    listKey: formatHistoryListKey(identity.id, 0),
    line1,
    parsedSymbol: parsed.symbol,
    parsedSide: parsed.side,
    parsedVolume: parsed.volume,
    line2: `${(d.volume ?? 0).toFixed(2)} at ${formatBackendPrice(d.price ?? 0)}`,
    time: timeStr,
    timeMs: resolveClosedRecordTimeMs(d),
    openTime: timeStr,
    closeTime: timeStr,
    profit: netProfit,
    recordKind: 'deal',

    // Only forward non-empty comments — EA names, manual notes, or reason codes
    note: noteStr,
    displayShortTime: shortTime(timeStr),
  };
}

// Turns one closed trade into a list row for the Positions tab. Field names differ between
// servers, so every value is looked up under several names.
function mapClosedPositionToRow(position: ClosedPosition): HistoryRow {
  const source = position as unknown as Record<string, unknown>;

  // Read symbol, side, size and open price.
  const symbol = pickTrimmedString(source, CLOSED_SYMBOL_KEYS) ?? '';
  const side = resolveClosedPositionSide(source, position.side);
  const volume = pickFiniteNumber(source, CLOSED_VOLUME_KEYS) ?? 0;
  const openPrice = pickFiniteNumber(source, CLOSED_OPEN_PRICE_KEYS) ?? 0;

  // Close price; if missing, the last known price; if that is missing too, the open price.
  const closePrice =
    pickFiniteNumber(source, CLOSED_CLOSE_PRICE_KEYS) ??
    pickFiniteNumber(source, CLOSED_FALLBACK_PRICE_KEYS) ??
    openPrice;

  // Open time.
  const openTimeRaw = pickHistoryTime(source, CLOSED_OPEN_TIME_KEYS);

  // The time shown on the card: the close time, else the last update time, else the open time.
  const displayTime =
    pickHistoryTime(source, CLOSED_CLOSE_TIME_KEYS) ??
    pickHistoryTime(source, CLOSED_UPDATE_TIME_KEYS) ??
    openTimeRaw;

  // Optional comment, and net profit including swap, commission and fee.
  const note = pickTrimmedString(source, CLOSED_NOTE_KEYS);
  const netProfit = resolveClosedPositionNetProfit(position);
  const baseIdentity = buildHistoryRowIdentity('hp', source, [symbol, side, displayTime, volume]);
  // Multiple partial closes of the same position share the same position ticket; qualify row `id`
  // with close deal / close time / closed volume so distinct partial closes are never dropped while
  // keeping `ticketLabel` clean (`#ticket`) and deduplicating true duplicate rows.
  const closeDealPart = normalizeHistoryIdPart(
    source.deal_ticket ?? source.close_deal ?? source.closeDeal ?? source.deal,
  );
  const closeTimePart = normalizeHistoryIdPart(displayTime);
  const closeVolPart = Number.isFinite(volume) ? volume.toFixed(4) : '';
  const partialCloseQualifier = [closeDealPart, closeTimePart, closeVolPart].filter(Boolean).join(':');
  const identity =
    partialCloseQualifier && baseIdentity.id === `hp-${baseIdentity.ticketLabel}`
      ? { id: `${baseIdentity.id}:${partialCloseQualifier}`, ticketLabel: baseIdentity.ticketLabel }
      : baseIdentity;
  const displayTimeStr = safeTimeStr(displayTime);

  // Build the row. Besides the display text, the raw values are kept for the closed-position card.
  const line1 = `${symbol} ${side} ${volume.toFixed(2)}`;
  const parsed = parseLine1(line1);
  const displayOpenPrice = Number.isFinite(openPrice) ? formatBackendPrice(openPrice) : '---';
  const displayClosePrice = Number.isFinite(closePrice) ? formatBackendPrice(closePrice) : '---';
  return {
    ...identity,
    listKey: formatHistoryListKey(identity.id, 0),
    line1,
    parsedSymbol: parsed.symbol,
    parsedSide: parsed.side,
    parsedVolume: parsed.volume,
    line2: `${displayOpenPrice} → ${displayClosePrice}`,
    time: displayTimeStr,
    timeMs: resolveClosedRecordTimeMs(position),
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
    displaySymbol: fmt.symbol(symbol),
    displayLots: formatHistoryLots(volume),
    displayOpenPrice,
    displayClosePrice,
    displayTimeWide: displayTimeStr.replace(' ', '   '),
  };
}

// Turns one server row into the card for its real kind. A closed position that arrived inside the
// orders list still becomes a position card, and an order that arrived inside the positions list
// still becomes an order card. The tab filter below then shows only the kind the user picked.
function mapServerRecordToHistoryRow(record: object, fallback: HistoryRecordKind, preclassified?: HistoryRecordKind): HistoryRow {
  const kind = preclassified ?? classifyHistoryRecord(record, fallback);
  if (kind === 'closed-position') return mapClosedPositionToRow(record as ClosedPosition);
  if (kind === 'deal') return mapDealToRow(record as Deal);
  return mapOrderToRow(record as LoginOrder);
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
  const [sortBy, setSortBy] = useState<SortBy | null>(null);

  // Opens the date filter screen natively on iOS (`formSheet`) and Android (`containedTransparentModal`).
  const openHistoryFilter = useCallback(() => {
    runImmediateAction('history.filter.open', () => {
      if (Platform.OS === 'ios' || Platform.OS === 'android') {
        router.push('/history/filter');
        return;
      }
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
  // and the translation function. Gate theme clock when hidden so unfocused History never re-renders
  // on the immediate theme-toggle frame.
  const T = useTheme({ active: isScreenFocused });
  const scrollSummary = shouldScrollTradingSummary(useResponsiveLayout());
  // Native-driver sticky Account Summary + Balance hero on iOS:
  // - Pulling down past top (`scrollY < 0`): translates down 1:1 on the UI thread so Account Summary
  //   and the Balance card move together with the fused details grid as one rigid card (matching Trade).
  // - Scrolling up (`scrollY >= 0`): clamps at `translateY = 0` so Account Summary + Balance stay
  //   pinned at the top while details, controls, and trade records scroll smoothly underneath.
  const isIosStickyHero = Platform.OS === 'ios' && !scrollSummary;
  const iosScrollY = useRef(new Animated.Value(0)).current;
  const iosHeroTranslateY = useMemo(
    () =>
      iosScrollY.interpolate({
        inputRange: [-1000, 0, 1],
        outputRange: [1000, 0, 0],
        extrapolateLeft: 'extend',
        extrapolateRight: 'clamp',
      }),
    [iosScrollY],
  );
  const iosHeroScrollEvent = useMemo(
    () =>
      Animated.event(
        [{ nativeEvent: { contentOffset: { y: iosScrollY } } }],
        { useNativeDriver: true },
      ),
    [iosScrollY],
  );
  const [iosStickyHeroHeight, setIosStickyHeroHeight] = useState(HISTORY_IOS_STICKY_HERO_DEFAULT_HEIGHT);
  const handleIosHeroLayout = useCallback((height: number) => {
    setIosStickyHeroHeight((current) => (Math.abs(current - height) < 0.25 ? current : height));
  }, []);
  const handleIosHeroOverlayLayout = useCallback(
    (event: { nativeEvent: { layout: { height: number } } }) => {
      const measuredHeight = event.nativeEvent.layout.height;
      if (Number.isFinite(measuredHeight) && measuredHeight > 0) {
        handleIosHeroLayout(measuredHeight);
      }
    },
    [handleIosHeroLayout],
  );
  useEffect(() => {
    if (!isIosStickyHero) {
      iosScrollY.setValue(0);
    }
  }, [iosScrollY, isIosStickyHero]);
  const { t } = useTranslation();

  // Synchronize list colors with `T = useTheme()` on every frame so switching Dark/Light mode
  // on another tab and tapping History on iOS never flashes a mismatched header/body palette.
  const isDark = T === GDark;
  const listIsDark = isDark;

  // Pick the color set and styles for the list. useMemo remembers a calculated value and only
  // recalculates it when the listed inputs change.
  const listT = listIsDark ? GDark : GLight;
  const styles = useMemo(
    // The iPhone look takes the card surfaces out of these styles; Android gets them unchanged.
    () => withHistoryIosPlainSurfaces(makeStyles(listT, listIsDark)),
    [listT, listIsDark],
  );
  // Memoize the Animated.View style array so React Native Fabric's `useAnimatedProps`
  // never rebuilds the native transform node or restores default `translateY = 0` mid-drag
  // when balance, focus, or list rows update on iPhone 15 / iOS 16–26.
  const iosStickyHeroAnimatedStyle = useMemo(
    () => [styles.iosStickyHeroOverlay, { transform: [{ translateY: iosHeroTranslateY }] }],
    [iosHeroTranslateY, styles.iosStickyHeroOverlay],
  );

  // The "Sort By" sheet: title, plain MT5-like look, opens at once with a slide. On iPhone the
  // same sheet also offers Orders, Positions and Deals (there is no separate Trade Records sheet).
  // Android's sheet is sort choices only; its tabs stay in the list. Choosing an option is a
  // low-priority update ("startTransition") so the tap itself stays smooth.
  const historySortSheetConfig = useMemo<Parameters<typeof showHistoryActionSheet>[0]>(() => ({
    title: t('Sort By'),
    presentation: 'mt5Plain',
    detent: 'adaptive',
    instantOpen: true,
    entryMotion: 'mt5Slide',
    runActionAfterClose: false,

    // A name for exactly this version of the sheet, so a prepared copy can be shown at once.
    visualKey: `history.sortBy|${sortBy ?? 'none'}|${HISTORY_IOS_PLAIN ? tab : ''}|${t('Sort By')}`,
    actions: [
      ...(HISTORY_IOS_PLAIN
        ? HISTORY_IOS_TABS.map((option) => ({
          label: t(option),
          selected: option === tab,
          onPress: () => startTransition(() => setTab(option)),
        }))
        : []),
      ...SORT_OPTIONS.map((option) => ({
        label: t(option),
        selected: option === sortBy,
        onPress: () => startTransition(() => setSortBy(option)),
      })),
    ],
  }), [sortBy, tab, t]);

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
      return undefined;
    }

    // Wait briefly so rapid tab sweeps across History never churn GlobalActionSheetHost,
    // and never evict Chart's already-warm 167-view Drawing Tools sheet for this lightweight
    // 6-row Sort sheet (which renders on demand in <3ms when the user taps Sort).
    const timer = setTimeout(() => {
      if (useUIState.getState().preloadedScopedActionSheets.chart) {
        return;
      }
      preloadHistoryActionSheet('history', historySortSheetConfig);
    }, 450);
    return () => clearTimeout(timer);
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

  // Strictly gate the heavy /orders/{login} query to tabs that render orders so viewing
  // Positions or Deals never triggers 50,000-row OFFSET scans every 30 s.
  const ordersTabActive = tab === 'Orders' || tab === 'Deals & Orders';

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
  const {
    data: rawPositionHistory = EMPTY_CLOSED_POSITIONS,
    refetch: refetchPositionHistory,
    isPending: positionsPending,
    isError: positionsError,
    dataUpdatedAt: positionsUpdatedAt = 0,
    isStale: positionsStale = false,
  } = usePositionHistoryQuery(accountLogin, {
    enabled: historyDataActive,
    subscribed: historySubscribed,
    from: positionHistoryRange.from,
    to: positionHistoryRange.to,
  });

  // Load the deals. "historyComplete" is false when the server could not send every deal.
  const {
    data: rawDeals = EMPTY_DEALS,
    refetch: refetchDeals,
    isPending: dealsPending,
    isFetching: dealsFetching,
    isError: dealsError,
    historyComplete,
    dataUpdatedAt: dealsUpdatedAt = 0,
    isStale: dealsStale = false,
  } = useAccountDealsQuery({
    login: accountLogin,
    enabled: historyDataActive,
    subscribed: historySubscribed,
  });

  // Load the orders for the chosen range only while an Orders-displaying tab is active.
  const {
    data: rawOrders = EMPTY_ORDERS,
    refetch: refetchOrders,
    isPending: ordersPending,
    isError: ordersError,
    dataUpdatedAt: ordersUpdatedAt = 0,
    isStale: ordersStale = false,
  } = useOrdersByLoginQuery(accountLogin, {
    enabled: historyDataActive && ordersTabActive,
    subscribed: historySubscribed,
    from: positionHistoryRange.from,
    to: positionHistoryRange.to,
  });

  // Staleness & mutation gate for focus refetches. `refetch()` bypasses
  // TanStack Query's staleTime, so forcing it on every tab focus re-walked
  // the multi-window history endpoint even when the cached data was still
  // fresh. The gate now refetches only when a query is genuinely stale
  // (invalidated by a close/trade event, or past its own staleTime — the
  // history query's is the 5-minute safety net), when it never loaded, when
  // it errored, or when local trade state changed since the last focus.
  // Fresh data is served from cache and the normal poll/invalidation paths
  // keep it current.
  const historyFocusRefetchGateRef = useRef<{
    lastRefetchedAt: number;
    lastMutationToken: string;
    shouldRefetch: () => boolean;
  }>({
    lastRefetchedAt: 0,
    lastMutationToken: '',
    shouldRefetch: () => true,
  });
  historyFocusRefetchGateRef.current.shouldRefetch = () => {
    const gate = historyFocusRefetchGateRef.current;
    const now = Date.now();
    const posState = usePositionsState.getState();
    const mutationToken = `${accountLogin ?? ''}:${positionHistoryRange.from ?? ''}:${positionHistoryRange.to ?? ''}:${posState.recentlyClosedPositions.length}:${posState.recentlyClosedDeals.length}:${posState.positions.length}`;
    const allQueriesTimestamped =
      positionsUpdatedAt > 0 &&
      dealsUpdatedAt > 0 &&
      (!ordersTabActive || ordersUpdatedAt > 0);
    const mutationOccurred =
      gate.lastMutationToken !== '' && gate.lastMutationToken !== mutationToken;
    const anyStale =
      positionsStale ||
      dealsStale ||
      (ordersTabActive && ordersStale);

    const shouldRefetch =
      !allQueriesTimestamped ||
      mutationOccurred ||
      positionsError ||
      dealsError ||
      (ordersTabActive && ordersError) ||
      anyStale;

    if (shouldRefetch) {
      gate.lastRefetchedAt = now;
      gate.lastMutationToken = mutationToken;
    }
    return shouldRefetch;
  };

  // useRef is a box that keeps a value between redraws without causing a redraw. Here it remembers
  // whether loading was active last time.
  // ── Refetch on tab focus ─────────────────────────────────────────────
  // When the user switches to the History tab, immediately fetch fresh data
  // from the server. This ensures that trades closed on other screens (Trade,
  // Chart, etc.) appear in the list without waiting for the polling interval.
  const wasFocusedRef = useRef(historyDataActive);
  useEffect(() => {
    // The user just came (back) to History: reload active lists only when
    // they are stale/errored/never-loaded or local trade state changed
    // (see the gate above). Fresh cached data within staleTime is served
    // as-is instead of forcing a bypass-staleTime refetch storm. Trades
    // closed on other screens invalidate these queries, which flips them
    // stale and passes the gate.
    if (historyDataActive && !wasFocusedRef.current) {
      if (historyFocusRefetchGateRef.current.shouldRefetch()) {
        refetchPositionHistory();
        refetchDeals();
        if (typeof ordersTabActive === 'undefined' || ordersTabActive) {
          refetchOrders();
        }
      }
    }

    wasFocusedRef.current = historyDataActive;
  }, [historyDataActive, isScreenFocused, ordersTabActive, refetchPositionHistory, refetchDeals, refetchOrders]);

  // The account id shown in the details grid, and the login as text for the summary query.
  const accountLoginStr = String(accountDetails?.id ?? accountLogin ?? '—');
  const accountLoginString = accountLogin !== undefined ? String(accountLogin) : undefined;

  // Prefer the real-time live balance whenever metrics have arrived so switching to History
  // right after closing a trade never flashes a stale pre-close REST balance.
  // Gate background updates on focus so hidden History never re-renders while scrolling other tabs.
  const retainedLiveAccountRef = useRef<{
    login: number;
    hasMetrics: boolean;
    balance: number;
    metricsStatus?: 'ok' | 'unavailable';
    stale?: boolean;
  } | null>(null);
  const lastLiveAccountLoginRef = useRef<number | undefined>(accountLogin);
  if (lastLiveAccountLoginRef.current !== accountLogin) {
    lastLiveAccountLoginRef.current = accountLogin;
    retainedLiveAccountRef.current = null;
  }
  if (retainedLiveAccountRef.current === null) {
    const initialLiveAccount = useLiveAccountState.getState();
    retainedLiveAccountRef.current = {
      login: initialLiveAccount.login,
      hasMetrics: initialLiveAccount.hasMetrics,
      balance: initialLiveAccount.balance,
      metricsStatus: initialLiveAccount.metricsStatus,
      stale: initialLiveAccount.stale,
    };
  }
  const liveAccountSnapshot = useLiveAccountState(
    useShallow((s) => (
      isScreenFocused
        ? {
          login: s.login,
          hasMetrics: s.hasMetrics,
          balance: s.balance,
          metricsStatus: s.metricsStatus,
          stale: s.stale,
        }
        : retainedLiveAccountRef.current as {
          login: number;
          hasMetrics: boolean;
          balance: number;
          metricsStatus?: 'ok' | 'unavailable';
          stale?: boolean;
        }
    )),
  );
  if (isScreenFocused) {
    retainedLiveAccountRef.current = liveAccountSnapshot;
  }
  const liveLoginMatchesActive =
    accountLogin === undefined ||
    liveAccountSnapshot.login === 0 ||
    liveAccountSnapshot.login === accountLogin;
  const hasLiveMetrics = liveLoginMatchesActive && liveAccountSnapshot.hasMetrics;
  const liveBalance = liveLoginMatchesActive ? liveAccountSnapshot.balance : 0;
  const liveAccountMetricsHealthy =
    hasLiveMetrics &&
    liveAccountSnapshot.metricsStatus !== 'unavailable' &&
    liveAccountSnapshot.stale !== true;

  // Load the account summary (balance, currency) from the server.
  // ── Account Summary from backend API ────────────────────────────────
  // GET /api/account/summary — provides balance, currency, leverage, etc.
  // Pauses the 5 s REST polling interval while live WebSocket account metrics are healthy.
  const { data: accountSummary } = useAccountSummary(accountLoginString, {
    enabled: historyDataActive,
    subscribed: historySubscribed,
    refetchInterval: liveAccountMetricsHealthy ? false : undefined,
  });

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

  // Closed positions are only displayed on the Positions tab or inside the expanded details summary.
  // Skipping deal-derivation & multi-source merging on Orders/Deals when details are collapsed avoids
  // scanning all rawDeals unnecessarily.
  const needsClosedPositions = tab === 'Positions' || historySummaryDetailsVisible;

  // Pad the pre-merge filter window by +/-2s so 1-second timestamp rounding collisions between server
  // position history and derived deals reconcile identically at range boundaries.
  const paddedClosedRange = useMemo(
    () => ({
      fromMs: effectiveHistoryFromMs != null ? effectiveHistoryFromMs - 2_000 : null,
      toMs: effectiveHistoryToMs != null ? effectiveHistoryToMs + 2_000 : null,
    }),
    [effectiveHistoryFromMs, effectiveHistoryToMs],
  );

  // Range-aware closed trades rebuilt from deals, filtered before pulling opening deals.
  const derivedClosedPositions = useMemo(
    () => (accountLogin !== undefined && needsClosedPositions
      ? deriveClosedPositionsFromDeals(rawDeals, paddedClosedRange)
      : EMPTY_CLOSED_POSITIONS),
    [accountLogin, needsClosedPositions, rawDeals, paddedClosedRange],
  );

  // Single-pass merge of ranged server closed positions, deal-derived closed positions, and
  // recently closed local positions (replacing double-nested merges over all-time deals).
  const positionHistory = useMemo(() => {
    if (accountLogin === undefined || !needsClosedPositions) {
      return EMPTY_CLOSED_POSITIONS;
    }
    const rangedRawPositions = filterClosedRecordsByDateRange(
      rawPositionHistory,
      paddedClosedRange.fromMs,
      paddedClosedRange.toMs,
    );
    const rangedRecentlyClosed = filterClosedRecordsByDateRange(
      recentlyClosedPositions,
      paddedClosedRange.fromMs,
      paddedClosedRange.toMs,
    );
    const merged = mergeClosedPositionSources(
      rangedRawPositions,
      derivedClosedPositions,
      rangedRecentlyClosed,
    );
    return filterClosedRecordsByDateRange(merged, effectiveHistoryFromMs, effectiveHistoryToMs);
  }, [
    accountLogin,
    derivedClosedPositions,
    effectiveHistoryFromMs,
    effectiveHistoryToMs,
    needsClosedPositions,
    paddedClosedRange,
    rawPositionHistory,
    recentlyClosedPositions,
  ]);

  // Merge locally synthesized closing (`entry_out`) deals with server deals so History -> Deals
  // shows a freshly closed trade at 0ms while deduplicating in O(N + M) via a symbol/volume index.
  const mergedDeals = useMemo(() => {
    if (recentlyClosedDeals.length === 0) return rawDeals;
    if (rawDeals.length === 0) return recentlyClosedDeals;

    const seenTickets = new Set<number>();
    const seenOutPositions = new Set<number>();
    const outSignaturesBySymbol = new Map<string, Map<number, Array<{ volume: number; time: number }>>>();

    for (let i = 0; i < rawDeals.length; i += 1) {
      const deal = rawDeals[i];
      if (Number.isFinite(deal.ticket) && deal.ticket > 0) {
        seenTickets.add(deal.ticket);
      }
      if (deal.entry === 'entry_out') {
        if (
          typeof deal.position_ticket === 'number' &&
          Number.isFinite(deal.position_ticket) &&
          deal.position_ticket > 0
        ) {
          seenOutPositions.add(deal.position_ticket);
        }
        const sym = String(deal.symbol ?? '').trim().toUpperCase();
        const volume = Number(deal.volume) || 0;
        const time = Number(deal.time) || 0;
        const volBucket = Math.round(volume * 10_000);
        let byVol = outSignaturesBySymbol.get(sym);
        if (!byVol) {
          byVol = new Map();
          outSignaturesBySymbol.set(sym, byVol);
        }
        let entries = byVol.get(volBucket);
        if (!entries) {
          entries = [];
          byVol.set(volBucket, entries);
        }
        entries.push({ volume, time });
      }
    }

    const matchesOutSignature = (sym: string, vol: number, dealTime: number): boolean => {
      const byVol = outSignaturesBySymbol.get(sym);
      if (!byVol) return false;
      const baseBucket = Math.round(vol * 10_000);
      for (let b = baseBucket - 1; b <= baseBucket + 1; b += 1) {
        const entries = byVol.get(b);
        if (!entries) continue;
        for (let i = 0; i < entries.length; i += 1) {
          const sig = entries[i];
          if (Math.abs(sig.volume - vol) < 1e-4 && Math.abs(sig.time - dealTime) <= 2) {
            return true;
          }
        }
      }
      return false;
    };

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
      return !matchesOutSignature(sym, vol, dealTime);
    });

    return freshLocalDeals.length > 0 ? [...freshLocalDeals, ...rawDeals] : rawDeals;
  }, [rawDeals, recentlyClosedDeals]);

  // Deals inside the chosen period.
  const dealHistory = useMemo(
    () => (accountLogin !== undefined ? filterClosedRecordsByDateRange(mergedDeals, effectiveHistoryFromMs, effectiveHistoryToMs) : EMPTY_DEALS),
    [accountLogin, mergedDeals, effectiveHistoryFromMs, effectiveHistoryToMs],
  );

  // Totals for the details grid: commission, closed P/L and deposit.
  // Decouple O(N) closed-position sums and O(M) balance-operation scans from live `balance` ticks
  // so a balance update costs only a single O(1) subtraction when fallback deposit is used.
  const closedMoneyTotals = useMemo(
    () => calculateClosedPositionsMoneyTotals(positionHistory),
    [positionHistory],
  );

  const depositFromDeals = useMemo(
    () => (accountLogin !== undefined ? calculateDepositFromBalanceOperations(rawDeals) : null),
    [accountLogin, rawDeals],
  );

  const { closedCommission, totalClosedPnl } = closedMoneyTotals;
  const hasActiveDateRangeFilter =
    effectiveHistoryFromMs != null || effectiveHistoryToMs != null;
  const deposit = depositFromDeals !== null
    ? depositFromDeals
    : hasActiveDateRangeFilter
      ? 0
      : (Number.isFinite(balance) ? balance : 0) - totalClosedPnl;

  const isScreenFocusedRef = useRef(isScreenFocused);
  isScreenFocusedRef.current = isScreenFocused;

  // Per-tab cache of mapped rows so switching tabs (Positions <-> Deals <-> Orders) reuses
  // previously formatted rows instead of discarding all tabs on every tab toggle.
  type TabMappedCacheEntry = {
    ordersSrc: LoginOrder[];
    ordersRows: HistoryRow[];
    dealsSrc: Deal[];
    dealsRows: HistoryRow[];
    positionsSrc: ClosedPosition[];
    positionsRows: HistoryRow[];
  };
  const mappedCacheRef = useRef<{ byTab: Map<Tab, TabMappedCacheEntry> }>({
    byTab: new Map(),
  });

  // Reset retained per-account row caches when switching accounts so rows from account A
  // can never flash briefly when opening History on account B.
  const lastMappedCacheAccountLoginRef = useRef<number | undefined>(accountLogin);
  if (lastMappedCacheAccountLoginRef.current !== accountLogin) {
    lastMappedCacheAccountLoginRef.current = accountLogin;
    mappedCacheRef.current = { byTab: new Map() };
    retainedRecentlyClosedRef.current = {
      recentlyClosedPositions: EMPTY_CLOSED_POSITIONS,
      recentlyClosedDeals: EMPTY_DEALS,
    };
  }

  // On Android, eagerly release mapped row caches and formatted broker times on tab blur
  // to stay within tight low-RAM budgets. On iOS, keep the active tab's mapped rows intact
  // across foreground tab switches (reclaimed on `background` / `memoryWarning` / `tradeClose`
  // below) so returning to History reuses identical row objects with zero flash.
  const wasFocusedForCacheRef = useRef(isScreenFocused);
  useEffect(() => {
    if (Platform.OS !== 'ios' && wasFocusedForCacheRef.current && !isScreenFocused) {
      mappedCacheRef.current = { byTab: new Map() };
      formattedBrokerTimeCache.clear();
    }
    wasFocusedForCacheRef.current = isScreenFocused;
  }, [isScreenFocused]);

  // Release retained server arrays & mapped row caches while blurred on background/memory
  // pressure so React Query GC can reclaim thousands of deal/order objects from Hermes heap.
  useEffect(() => registerMemoryPressureListener((reason) => {
    if (
      !isScreenFocusedRef.current &&
      (reason === 'background' || reason === 'memoryWarning' || reason === 'manual' || (reason as string) === 'tradeClose' || (reason as string) === 'tradeBurst')
    ) {
      mappedCacheRef.current = { byTab: new Map() };
      retainedRecentlyClosedRef.current = { recentlyClosedPositions: EMPTY_CLOSED_POSITIONS, recentlyClosedDeals: EMPTY_DEALS };
    }
  }), []);

  // Deduplicate and map ONLY records that belong to the active tab so opening History on
  // Positions never spends JS time formatting thousands of hidden Orders or Deals rows.
  // Each mapped row already carries its collision-free `listKey` (avoiding redundant tab re-filter
  // and full-array spread + JSON.stringify passes).
  const mergedUniqueHistoryRows = useMemo<HistoryRow[]>(() => {
    let cache = mappedCacheRef.current.byTab.get(tab);
    if (!cache) {
      cache = {
        ordersSrc: EMPTY_ORDERS,
        ordersRows: [],
        dealsSrc: EMPTY_DEALS,
        dealsRows: [],
        positionsSrc: EMPTY_CLOSED_POSITIONS,
        positionsRows: [],
      };
      mappedCacheRef.current.byTab.set(tab, cache);
    }

    const mapMatchingForTab = <T extends object>(sourceList: readonly T[], fallback: HistoryRecordKind): HistoryRow[] => {
      if (sourceList.length === 0) return [];
      const mapped: HistoryRow[] = [];
      for (let i = 0; i < sourceList.length; i += 1) {
        const record = sourceList[i];
        const kind = classifyHistoryRecord(record, fallback);
        if (!recordKindMatchesHistoryTab(tab, kind)) continue;
        mapped.push(mapServerRecordToHistoryRow(record, fallback, kind));
      }
      return mapped;
    };

    if (cache.ordersSrc !== orderHistory) {
      cache.ordersSrc = orderHistory;
      cache.ordersRows = mapMatchingForTab(orderHistory, 'order');
    }
    if (cache.dealsSrc !== dealHistory) {
      cache.dealsSrc = dealHistory;
      cache.dealsRows = mapMatchingForTab(dealHistory, 'deal');
    }
    if (cache.positionsSrc !== positionHistory) {
      cache.positionsSrc = positionHistory;
      cache.positionsRows = mapMatchingForTab(positionHistory, 'closed-position');
    }

    // One list per kind. Positions from the positions list win when the same row is in two lists.
    const seenIds = new Set<string>();
    const rows: HistoryRow[] = [];
    const pushUnique = (row: HistoryRow) => {
      if (seenIds.has(row.id)) return;
      seenIds.add(row.id);
      rows.push(row);
    };
    for (let i = 0; i < cache.positionsRows.length; i += 1) pushUnique(cache.positionsRows[i]);
    for (let i = 0; i < cache.ordersRows.length; i += 1) pushUnique(cache.ordersRows[i]);
    for (let i = 0; i < cache.dealsRows.length; i += 1) pushUnique(cache.dealsRows[i]);
    return rows;
  }, [dealHistory, orderHistory, positionHistory, tab]);

  // Rows are already tab-filtered and keyed during mapping; sort in the chosen order.
  const data = useMemo(() => sortHistoryRows(mergedUniqueHistoryRows, sortBy), [mergedUniqueHistoryRows, sortBy]);

  // Viewport-first lazy loading: only mount what fills the current screen first, then
  // progressively append bounded batches on scroll (`onEndReached`) on both Android & iOS.
  const { width: windowWidth, height: windowHeight, fontScale: windowFontScale } = useWindowDimensions();
  const safeInsets = useSafeAreaInsets();
  const plainHorizontalPadding = Math.round(
    Math.min(
      spacing.md + 12,
      Math.max(spacing.md, (windowWidth - 320) * 0.25 + spacing.md),
    ),
  );
  const viewportConfig = useMemo(() => computeHistoryViewportConfig(windowHeight), [windowHeight]);
  const [visibleRowLimit, setVisibleRowLimit] = useState<number>(() => viewportConfig.initialVisibleCount);
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    loadingMoreRef.current = false;
    setVisibleRowLimit(viewportConfig.initialVisibleCount);
  }, [tab, sortBy, historyRange, historyFromMs, historyToMs, accountLogin, viewportConfig.initialVisibleCount]);

  const visibleData = useMemo(
    () => sliceVisibleHistoryRows(data, visibleRowLimit),
    [data, visibleRowLimit],
  );
  // Enable O(1) deterministic `getItemLayout` whenever all rendered rows have uniform height
  // (plain mobile layout at standard font scale with no visible note lines) so fast flings and
  // scroll-to-index never stall waiting on async native cell measurement.
  // Compute note presence once on the full `data` list (not `visibleData`) so `getItemLayout`
  // never flips mid-scroll when a row containing a comment enters the lazy viewport slice.
  const hasAnyHistoryNote = useMemo(
    () => data.some((row) => shouldShowHistoryNote(row.note)),
    [data],
  );
  const useUniformHistoryRowLayout =
    HISTORY_IOS_PLAIN &&
    windowFontScale <= 1.05 &&
    !hasAnyHistoryNote;
  const historyGetItemLayout = useUniformHistoryRowLayout ? getPlainHistoryItemLayout : undefined;
  const hasMoreRows = shouldAdvanceLazyBatch(visibleData.length, data.length);

  const handleLoadMoreHistory = useCallback(() => {
    if (!hasMoreRows || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    startTransition(() => {
      setVisibleRowLimit((current) =>
        computeNextLazyVisibleCount(current, data.length, viewportConfig.lazyBatchSize),
      );
    });
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        loadingMoreRef.current = false;
      });
    } else {
      loadingMoreRef.current = false;
    }
  }, [data.length, hasMoreRows, viewportConfig.lazyBatchSize]);

  // Draws one row of the list.
  const renderHistoryRow = useCallback(
    ({ item }: { item: HistoryRow }) => (
      <HistoryItemRow
        item={item}
        T={listT}
        isDark={listIsDark}
        currency={currency}
        plainHorizontalPadding={plainHorizontalPadding}
      />
    ),
    [listT, currency, listIsDark, plainHorizontalPadding],
  );

  const iosScrollPauseHandlers = useIosScrollPauseHandlers();

  const handleSelectTab = useCallback((nextTab: Tab) => {
    startTransition(() => setTab(nextTab));
  }, []);

  // Fused single-pass aggregates over `data` (netProfit, winRate, filledCount) with zero
  // intermediate arrays.
  const { netProfit, winRate, filledCount } = useMemo(() => {
    let profitSum = 0;
    let wins = 0;
    let losses = 0;
    let filled = 0;
    for (let i = 0; i < data.length; i += 1) {
      const item = data[i];
      const p = item.profit;
      if (typeof p === 'number') {
        profitSum += p;
        if (Number.isFinite(p) && p !== 0) {
          if (p > 0) wins += 1;
          else losses += 1;
        }
      }
      if (item.status === 'filled') {
        filled += 1;
      }
    }
    return {
      netProfit: profitSum,
      winRate: `${calculateWinRatePercentFromCounts({ wins, losses })}%`,
      filledCount: filled,
    };
  }, [data]);

  // Green for profit, red for loss, plain for zero.
  const netTone: Tone = netProfit > 0 ? 'positive' : netProfit < 0 ? 'negative' : 'neutral';

  // Translated name of the chosen period.
  const historyRangeLabel = t(historyRange);

  // Opens or closes the summary details grid when the balance is tapped.
  const toggleHistorySummaryDetails = useCallback(() => {
    setHistorySummaryDetailsVisible(!historySummaryDetailsVisible);
  }, [historySummaryDetailsVisible, setHistorySummaryDetailsVisible]);

  // Show an error only when the lists this tab needs all failed. Tabs that use two lists can still
  // show something when only one of them failed.
  const historyError = accountLogin !== undefined && (tab === 'Orders' ? ordersError : tab === 'Deals' ? dealsError : tab === 'Deals & Orders' ? dealsError && ordersError : positionsError && dealsError);

  // True while the active tab's underlying query has not yet received any initial response.
  const activeTabPending =
    tab === 'Orders'
      ? ordersPending
      : tab === 'Deals'
        ? dealsPending
        : tab === 'Deals & Orders'
          ? dealsPending || ordersPending
          : positionsPending || dealsPending;

  // Show the initial loading skeleton whenever the list is still empty and the active tab's
  // query is still pending (including Frame 0 before deferred focus settles on eagerly-mounted
  // iOS tabs), so iOS never flashes "No history records" / "0" -> skeleton -> rows on open.
  const historyLoading =
    accountLogin !== undefined &&
    data.length === 0 &&
    !historyError &&
    activeTabPending;

  // "Retry" button: load again only the lists this tab needs.
  const retryHistory = useCallback(() => {
    // Hidden screen or no account: nothing to retry.
    if (!historyDataActive || accountLogin === undefined) return;
    if (tab === 'Orders') void refetchOrders();
    else if (tab === 'Deals') void refetchDeals();
    else if (tab === 'Deals & Orders') { void refetchDeals(); void refetchOrders(); }
    else { void refetchPositionHistory(); void refetchDeals(); }
  }, [accountLogin, historyDataActive, refetchDeals, refetchOrders, refetchPositionHistory, tab]);

  // True only while an incomplete multi-page deal stream is still fetching after the first
  // viewport painted. Routine focus and 30s background refreshes of an already-loaded list must
  // stay silent so `HistoryLazyFooter` never blinks "Loading more..." on and off under rows.
  const historyFetchingMore =
    accountLogin !== undefined &&
    visibleData.length > 0 &&
    !historyError &&
    tab !== 'Orders' &&
    historyComplete === false &&
    dealsFetching;

  // Message for an empty list: an error text, or a warning that the server sent only part of the
  // deals (does not matter for the Orders tab). None when there is no account.
  const historyNotice = accountLogin === undefined ? null : historyError ? t('Could not refresh history. Please retry.') : tab !== 'Orders' && historyComplete === false ? t('History is incomplete. Some records and totals may be missing.') : null;

  // Dynamic bottom clearance derived consistently from BottomTabBarHeightContext and safe-area insets across platforms.
  const bottomTabBarHeight = useContext(BottomTabBarHeightContext);
  const listBottomPadding = useMemo(() => {
    const measuredTabBarHeight =
      typeof bottomTabBarHeight === 'number' && Number.isFinite(bottomTabBarHeight) && bottomTabBarHeight > 0
        ? bottomTabBarHeight
        : 0;
    if (Platform.OS === 'ios') {
      return Math.ceil(measuredTabBarHeight > 0 ? measuredTabBarHeight + 20 : safeInsets.bottom + 82);
    }
    return Math.max(24, Math.round(measuredTabBarHeight > 0 ? measuredTabBarHeight * 0.35 : safeInsets.bottom + 24));
  }, [bottomTabBarHeight, safeInsets.bottom]);

  const listContentContainerStyle = useMemo(
    () => [styles.listContent, { paddingBottom: listBottomPadding }],
    [listBottomPadding, styles.listContent],
  );

  // Only spin the ActivityIndicator while History is actually loading AND visible on screen,
  // keeping hidden iOS tabs completely idle (0 CoreAnimation work) while preventing any
  // `listEmptyComponent` identity churn on warm tab visits (`historyLoading === false`).
  const animateLoadingSpinner = historyLoading && isScreenFocused;

  const listEmptyComponent = useMemo(
    () => (
      <View style={lazyStyles.emptyWrap} accessibilityLiveRegion="polite">
        {historyLoading ? (
          <>
            <View style={lazyStyles.loadingBadgeRow}>
              <ActivityIndicator size="small" color={listT.accent} animating={animateLoadingSpinner} />
              <Text style={[styles.emptyText, { color: listT.textMuted }]}>{t('Loading history...')}</Text>
            </View>
            <HistoryViewportSkeleton count={viewportConfig.skeletonRowCount} isDark={listIsDark} />
          </>
        ) : (
          <View style={lazyStyles.emptyMessageBox}>
            <Text style={[styles.emptyText, { color: listT.textMuted }]}>{historyNotice ?? t('No history records')}</Text>
            {historyNotice ? <FastPressable accessibilityRole="button" accessibilityLabel={t('Retry')} onPress={retryHistory}><Text style={{ color: listT.accent }}>{t('Retry')}</Text></FastPressable> : null}
          </View>
        )}
      </View>
    ),
    [animateLoadingSpinner, historyLoading, historyNotice, listIsDark, listT.accent, listT.textMuted, retryHistory, styles.emptyText, t, viewportConfig.skeletonRowCount],
  );

  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const lowMemoryListThrottling = conserveMemory;
  // Keep virtualized list window & initial render count constant across tab switches on
  // high-RAM devices (both iOS and Android) so rapid tab sweeps never shrink/regrow History
  // FlatList cells, while tightening windowSize/batching on memory-conserving devices.
  const listInitialNumToRender = viewportConfig.initialRenderCount;
  const listWindowSize = Platform.OS === 'ios' ? 5 : 4;
  const effectiveListInitialNumToRender = lowMemoryListThrottling
    ? (isScreenFocused ? Math.min(viewportConfig.initialRenderCount, 8) : 3)
    : listInitialNumToRender;
  const effectiveListWindowSize = lowMemoryListThrottling
    ? (isScreenFocused ? 3 : 1)
    : listWindowSize;

  const listFooterComponent = useMemo(
    () => (
      <HistoryLazyFooter
        visibleCount={visibleData.length}
        totalCount={data.length}
        hasMoreRows={hasMoreRows}
        fetchingMore={historyFetchingMore}
        initialVisibleCount={viewportConfig.initialVisibleCount}
        accentColor={listT.accent}
        mutedColor={listT.textMuted}
        loadingMoreLabel={t('Loading more...')}
        recordsLabel={t('records')}
      />
    ),
    [data.length, hasMoreRows, historyFetchingMore, listT.accent, listT.textMuted, t, viewportConfig.initialVisibleCount, visibleData.length],
  );

  // Everything under the top bar, built once and only rebuilt when one of the listed values
  // changes.
  const historyBodyContent = useMemo(() => {
    // The "Account Summary" title and the balance card.
    const historySummaryHeader = (
      <>
        <View pointerEvents="none">
          <Text style={styles.accountSummaryHeading}>{t('Account Summary')}</Text>
        </View>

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
            {/* "Balance" label on the left (with trailing colon on iOS to match TradeIosLayout). */}
            <Text style={[styles.summaryLabel, { color: HISTORY_IOS_PLAIN ? listT.text : listT.textMuted }]}>
              {HISTORY_IOS_PLAIN ? `${t('Balance')}:` : t('Balance')}
            </Text>

            {/* Balance amount and currency on the right. The amount shrinks to fit; "--" when
                unknown. */}
            <View style={styles.summaryBalanceInline}>
              <Text
                style={[styles.summaryBalanceValue, { color: listT.text }]}
                numberOfLines={1}
                adjustsFontSizeToFit={Math.abs(balance) >= 1_000_000}
                minimumFontScale={0.82}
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
        summaryBalance={scrollSummary ? balance : undefined}
        summaryCurrency={scrollSummary ? currency : undefined}
        toggleHistorySummaryDetails={scrollSummary ? toggleHistorySummaryDetails : undefined}
        iosStickyHeroSpacerHeight={isIosStickyHero ? iosStickyHeroHeight : undefined}
        historySummaryDetailsVisible={historySummaryDetailsVisible}
        styles={styles}
        listIsDark={listIsDark}
        listT={listT}
        t={t}
        accountLoginStr={accountLoginStr}
        deposit={deposit}
        totalClosedPnl={totalClosedPnl}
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
        plainHorizontalPadding={plainHorizontalPadding}
      />
    );

    if (isIosStickyHero) {
      return (
        <View style={styles.iosStickySummaryHost}>
          {/* On iOS normal viewports, drive the Account Summary + Balance overlay from the list's
              native scroll offset so pull-down bounce moves the entire fused card as one unit
              (zero stretch/gap) while scrolling up pins Balance cleanly at the top. */}
          <Animated.FlatList
            keyboardShouldPersistTaps="always"
            canCancelContentTouches
            nestedScrollEnabled
            bounces
            alwaysBounceVertical
            automaticallyAdjustContentInsets={false}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustsScrollIndicatorInsets={false}
            style={styles.iosStickyList}
            extraData={tab}
            data={visibleData}
            keyExtractor={historyRowKey}
            getItemLayout={historyGetItemLayout}
            contentContainerStyle={listContentContainerStyle}
            showsVerticalScrollIndicator={false}
            initialNumToRender={effectiveListInitialNumToRender}
            maxToRenderPerBatch={lowMemoryListThrottling ? 4 : 6}
            updateCellsBatchingPeriod={lowMemoryListThrottling ? 50 : 32}
            windowSize={effectiveListWindowSize}
            removeClippedSubviews={false}
            scrollEventThrottle={1}
            onScroll={iosHeroScrollEvent}
            onEndReached={handleLoadMoreHistory}
            onEndReachedThreshold={0.45}
            {...iosScrollPauseHandlers}
            ListHeaderComponent={listHeader}
            renderItem={renderHistoryRow}
            ListEmptyComponent={listEmptyComponent}
            ListFooterComponent={listFooterComponent}
          />
          <Animated.View
            pointerEvents="box-none"
            onLayout={handleIosHeroOverlayLayout}
            style={iosStickyHeroAnimatedStyle}
          >
            {historySummaryHeader}
          </Animated.View>
        </View>
      );
    }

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
          {...(Platform.OS === 'ios'
            ? {
              bounces: true,
              alwaysBounceVertical: true,
              automaticallyAdjustContentInsets: false,
              contentInsetAdjustmentBehavior: 'never' as const,
              automaticallyAdjustsScrollIndicatorInsets: false,
            }
            : undefined)}
          style={styles.list}
          extraData={tab}
          data={visibleData}
          keyExtractor={historyRowKey}
          getItemLayout={historyGetItemLayout}
          contentContainerStyle={listContentContainerStyle}
          showsVerticalScrollIndicator={false}
          initialNumToRender={effectiveListInitialNumToRender}
          maxToRenderPerBatch={lowMemoryListThrottling ? 4 : (Platform.OS === 'ios' ? 6 : 8)}
          updateCellsBatchingPeriod={lowMemoryListThrottling ? 50 : (Platform.OS === 'ios' ? 32 : 16)}
          windowSize={effectiveListWindowSize}
          removeClippedSubviews={false}
          onEndReached={handleLoadMoreHistory}
          onEndReachedThreshold={0.45}
          {...iosScrollPauseHandlers}

          // Everything above the rows scrolls with the list.
          ListHeaderComponent={listHeader}

          // How each row is drawn.
          renderItem={renderHistoryRow}

          // Shown when the list is empty: viewport skeleton rows + "Loading history...", or the
          // error/incomplete message with a Retry button, or "No history records". Screen readers
          // announce changes.
          ListEmptyComponent={listEmptyComponent}

          // Subtle inline spinner while lazy-loading next batches or streaming older server pages.
          ListFooterComponent={listFooterComponent}
        />
      </>
    );

    // Values that make the screen body rebuild when they change.
  }, [
    accountLoginStr,
    lowMemoryListThrottling,
    balance,
    closedCommission,
    currency,
    data.length,
    deposit,
    filledCount,
    handleIosHeroOverlayLayout,
    handleLoadMoreHistory,
    handleSelectTab,
    historyError,
    historyGetItemLayout,
    historyLoading,
    historyRangeLabel,
    historySummaryDetailsVisible,
    iosHeroScrollEvent,
    iosScrollPauseHandlers,
    iosStickyHeroAnimatedStyle,
    iosStickyHeroHeight,
    isIosStickyHero,
    listContentContainerStyle,
    listEmptyComponent,
    listFooterComponent,
    effectiveListInitialNumToRender,
    listIsDark,
    listT,
    effectiveListWindowSize,
    netProfit,
    netTone,
    openHistoryFilter,
    openHistorySortSheet,
    plainHorizontalPadding,
    renderHistoryRow,
    scrollSummary,
    styles,
    t,
    tab,
    toggleHistorySummaryDetails,
    totalClosedPnl,
    useUniformHistoryRowLayout,
    visibleData,
    winRate,
  ]);

  // The screen: dark background in dark mode, the "History" top bar, then the body above.
  return (
    <Screen noBottomInset style={isDark ? DARK_HISTORY_SCREEN_STYLE : undefined}>
      {/* iPhone look: the top bar carries the History filter on the right of the title.
          Sort By is the "..." on the list band, and that sheet also holds Orders, Positions
          and Deals. Android keeps the plain title; its controls are the row inside the list. */}
      {HISTORY_IOS_PLAIN ? (
        <AppHeader
          title={t('History')}
          noBorder
          sideSlotWidth={HISTORY_IOS_HEADER_ACTIONS_WIDTH}
          rightActions={
            <HistoryIosHeaderActions
              color={T.text}
              filterLabel={t('Range')}
              onFilter={openHistoryFilter}
            />
          }
        />
      ) : (
        <AppHeader title={t('History')} noBorder />
      )}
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

type HistoryListHeaderProps = {
  scrollSummary: boolean;
  summaryHeader: ReactNode;
  summaryBalance?: number;
  summaryCurrency?: string;
  toggleHistorySummaryDetails?: () => void;
  iosStickyHeroSpacerHeight?: number;
  historySummaryDetailsVisible: boolean;
  styles: ReturnType<typeof createHistoryStyles>;
  listIsDark: boolean;
  listT: ThemeColors;
  t: (key: string) => string;
  accountLoginStr: string;
  deposit: number;
  totalClosedPnl: number;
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
  plainHorizontalPadding?: number;
};

// Compare primitive header inputs instead of the fresh `summaryHeader` ReactNode wrapper so
// lazy-pagination (`visibleData`) and balance-only updates never force `HistoryListHeader` to re-render.
function areHistoryListHeaderPropsEqual(prev: HistoryListHeaderProps, next: HistoryListHeaderProps): boolean {
  return (
    prev.scrollSummary === next.scrollSummary &&
    prev.summaryBalance === next.summaryBalance &&
    prev.summaryCurrency === next.summaryCurrency &&
    prev.toggleHistorySummaryDetails === next.toggleHistorySummaryDetails &&
    prev.iosStickyHeroSpacerHeight === next.iosStickyHeroSpacerHeight &&
    prev.historySummaryDetailsVisible === next.historySummaryDetailsVisible &&
    prev.styles === next.styles &&
    prev.listIsDark === next.listIsDark &&
    prev.listT === next.listT &&
    prev.t === next.t &&
    prev.accountLoginStr === next.accountLoginStr &&
    prev.deposit === next.deposit &&
    prev.totalClosedPnl === next.totalClosedPnl &&
    prev.closedCommission === next.closedCommission &&
    prev.historyRangeLabel === next.historyRangeLabel &&
    prev.openHistoryFilter === next.openHistoryFilter &&
    prev.openHistorySortSheet === next.openHistorySortSheet &&
    prev.tab === next.tab &&
    prev.onSelectTab === next.onSelectTab &&
    prev.historyLoading === next.historyLoading &&
    prev.historyError === next.historyError &&
    prev.dataLength === next.dataLength &&
    prev.filledCount === next.filledCount &&
    prev.winRate === next.winRate &&
    prev.netProfit === next.netProfit &&
    prev.netTone === next.netTone &&
    prev.plainHorizontalPadding === next.plainHorizontalPadding
  );
}

const HistoryListHeader = memo(function HistoryListHeader({
  scrollSummary,
  summaryHeader,
  iosStickyHeroSpacerHeight,
  historySummaryDetailsVisible,
  styles,
  listIsDark,
  listT,
  t,
  accountLoginStr,
  deposit,
  totalClosedPnl,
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
  plainHorizontalPadding = spacing.md + 12,
}: HistoryListHeaderProps) {
  const useIosStickySpacer =
    !scrollSummary &&
    typeof iosStickyHeroSpacerHeight === 'number' &&
    iosStickyHeroSpacerHeight > 0;

  return (
    <>
      {/* On small screens or with large text, the balance scrolls with the list instead of
          staying fixed. */}
      {scrollSummary ? summaryHeader : null}
      {useIosStickySpacer ? <View pointerEvents="none" style={{ height: iosStickyHeroSpacerHeight }} /> : null}

      {/* iPhone look: the same details as the grid below, but as a plain vertical list (one item
          per line, name on the left and value on the right, like the account rows of the Trade
          screen). Only while opened, like the grid. */}
      {HISTORY_IOS_PLAIN && historySummaryDetailsVisible ? (
        <HistoryIosDetailsList
          T={listT}
          t={t}
          accountLogin={accountLoginStr}
          deposit={deposit}
          closedCommission={closedCommission}
        />
      ) : null}

      {/* Summary details grid, only while opened. It looks like the bottom half of the
          balance card. Not drawn in the iPhone look, which uses the list above instead. */}
      {!HISTORY_IOS_PLAIN && historySummaryDetailsVisible ? (
        <View
          style={[
            styles.summaryDetailsCard,
            scrollSummary && styles.summaryDetailsCardScrolling,
            useIosStickySpacer && styles.summaryDetailsCardIosSticky,
          ]}
        >
          {/* Grid row: Account ID and Deposit. */}
          <View style={[styles.gridRow, { borderBottomWidth: 1, borderBottomColor: listIsDark ? 'rgba(255,255,255,0.06)' : listT.borderSubtle }]}>
            <View style={[styles.gridCol, { borderRightWidth: 1, borderRightColor: listIsDark ? 'rgba(255,255,255,0.06)' : listT.borderSubtle }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[styles.gridLabel, { color: listIsDark ? 'rgba(148,163,184,0.5)' : listT.textMuted }]}>{t('Account ID')}:</Text>
              </View>
              <Text style={[styles.gridValue, { color: listT.text, opacity: 0.7 }]}>{accountLoginStr}</Text>
            </View>
            <View style={styles.gridCol}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[styles.gridLabel, { color: listIsDark ? 'rgba(148,163,184,0.5)' : listT.textMuted }]}>{t('Deposit')}:</Text>
              </View>
              <Text style={[styles.gridValue, { color: listT.text, opacity: 0.7 }]}>{fmt.int(deposit)}</Text>
            </View>
          </View>

          {/* Grid row: Closed P/L (green when zero or more, red when negative) and Commission. */}
          <View style={[styles.gridRow, { borderBottomWidth: 1, borderBottomColor: listIsDark ? 'rgba(255,255,255,0.06)' : listT.borderSubtle }]}>
            <View style={[styles.gridCol, { borderRightWidth: 1, borderRightColor: listIsDark ? 'rgba(255,255,255,0.06)' : listT.borderSubtle }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[styles.gridLabel, { color: listIsDark ? 'rgba(148,163,184,0.5)' : listT.textMuted }]}>{t('Closed P/L')}:</Text>
              </View>
              <Text style={[styles.gridValue, { color: totalClosedPnl >= 0 ? listT.up : listT.down, opacity: 0.9 }]}>{fmt.pnl(totalClosedPnl)}</Text>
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
        {/* Top line: Sort button, tabs, filter (clock) button. Not drawn in the iPhone look: there
            the date filter is the clock on the right of the "History" title
            (HistoryIosHeaderActions.tsx), and Sort By is the "..." on the list band. */}
        {HISTORY_IOS_PLAIN ? null : (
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
        )}

        {/* Summary lines, name on the left and value on the right, like the Trade account rows.
            In the iPhone look nothing sits above them in this block. */}
        <View style={[styles.metricsRow, HISTORY_IOS_PLAIN && historyIosStyles.metricsRow]}>
          {/* Range: the period chosen from the date filter. On iPhone it only shows that period.
              Android still opens the filter from this pill. */}
          <MetricPill
            label={t('Range')}
            value={historyRangeLabel}
            icon='calendar-outline'
            tone='neutral'
            T={listT}
            isDark={listIsDark}
            onPress={HISTORY_IOS_PLAIN ? undefined : openHistoryFilter}
          />

          {/* On Orders, filled orders out of all orders. On the other tabs Android shows the
              win rate. iPhone does not show Win Rate. "--" while loading or when loading failed
              with nothing to show. */}
          {HISTORY_IOS_PLAIN && tab !== 'Orders' ? null : (
            <MetricPill
              label={tab === 'Orders' ? t('Filled') : t('Win Rate')}
              value={historyLoading || (historyError && dataLength === 0) ? '--' : tab === 'Orders' ? `${filledCount} / ${dataLength}` : winRate}
              icon={tab === 'Orders' ? 'checkmark-done-outline' : 'stats-chart-outline'}
              tone={tab === 'Orders' ? (filledCount > 0 ? 'positive' : 'neutral') : 'positive'}
              T={listT}
              isDark={listIsDark}
            />
          )}

          {/* Trades pill: number of rows shown. */}
          <MetricPill label={t('Trades')} value={historyLoading || (historyError && dataLength === 0) ? '--' : String(dataLength)} icon='layers-outline' tone='neutral' T={listT} isDark={listIsDark} />

          {/* Net P/L pill, green or red. It only shows the number; tapping it does nothing (the
              separate Net Profit/Loss screen it used to open was removed). */}
          <MetricPill
            label={t('Net P/L')}
            value={historyLoading || (historyError && dataLength === 0) ? '--' : fmt.pnl(netProfit)}
            icon='wallet-outline'
            tone={netTone}
            T={listT}
            isDark={listIsDark}
          />
        </View>
      </View>

      {/* iPhone: the same band as Trade, "Positions" (or Orders / Deals) on the left and "..."
          on the right. The "..." opens Sort By, which also holds those three record types.
          Android keeps the "Trade Records" title and the record count. */}
      {HISTORY_IOS_PLAIN ? (
        <View style={[historyIosStyles.recordBand, getPlainRecordBandPaddingStyle(plainHorizontalPadding), { backgroundColor: listIsDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.05)' }]}>
          <Text style={[historyIosStyles.recordBandTitle, { color: listT.text }]}>{t(tab)}</Text>
          <FastPressable
            onPress={openHistorySortSheet}
            latencyLabel="history.sort.open"
            accessibilityRole="button"
            accessibilityLabel={t('Sort By')}
            unstable_pressDelay={0}
            hitSlop={10}
            style={historyIosStyles.recordBandMenu}
          >
            <Ionicons name="ellipsis-horizontal" size={20} color={listT.textMuted} />
          </FastPressable>
        </View>
      ) : (
        <View style={[styles.sectionHeader, { borderBottomColor: listT.border }]}>
          <View>
            <Text style={[styles.sectionTitle, { color: listT.text }]}>{t('Trade Records')}</Text>
            <Text style={[styles.sectionMeta, { color: listT.textMuted }]}>{dataLength} {t('records')}</Text>
          </View>
        </View>
      )}
    </>
  );
}, areHistoryListHeaderPropsEqual);

// Lot size the same way the Trade screen prints it: two decimals, and micro-lots stay visible.
function formatHistoryLots(value: number): string {
  const safe = Number.isFinite(value) && value > 0 ? value : 0;
  if (!(safe > 0)) return '0.00';
  const rounded = Math.round(safe * 1e8) / 1e8;
  const fixed2 = rounded.toFixed(2);
  if (Math.abs(rounded - parseFloat(fixed2)) < 1e-8) return fixed2;
  return rounded.toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
}

// Comment under a row. Callers decide whether the comment is shown.
function HistoryNoteLine({ note, T }: { note: string; T: ThemeColors }) {
  return (
    <View style={hRow.noteRow}>
      <Ionicons name="chatbubble-ellipses-outline" size={11} color={T.textMuted} />
      <Text style={[hRow.noteText, { color: T.textMuted }]} numberOfLines={1}>{note}</Text>
    </View>
  );
}

// The inside of a history row, matching a Trade position: symbol, side and size on the
// left with the prices under them, and the profit on the right. The iPhone look hides the
// ticket and the time, drops the side pill, and shows a larger profit number.
function HistoryTradeLikeBody({
  T,
  ticket,
  symbol,
  side,
  isBuy,
  isSell,
  volume,
  openText,
  closeText,
  priceFallback,
  profit,
  currency,
  timeText,
  statusSlot,
}: {
  T: ThemeColors;
  ticket: string;
  symbol: string;
  side: string;
  isBuy: boolean;
  isSell: boolean;
  volume: string;
  openText?: string;
  closeText?: string;
  priceFallback: string;
  profit: number | null;
  currency: string;
  timeText: string;
  statusSlot?: ReactNode;
}) {
  const sideColor = isBuy ? T.trading.buy.hover : isSell ? T.trading.sell.hover : T.textMuted;
  const showArrow = openText != null || closeText != null;
  const profitText = profit === null
    ? null
    : HISTORY_IOS_PLAIN
      ? formatLivePositionPnl(profit).replace(/^\+/, '')
      : `${formatLivePositionPnl(profit)} ${currency}`;

  return (
    <View style={[hRow.headerRow, HISTORY_IOS_PLAIN && hRow.headerRowPlain]}>
      <View style={[hRow.leftCol, HISTORY_IOS_PLAIN && hRow.leftColPlain]}>
        {HISTORY_IOS_PLAIN ? null : (
          <Text style={[hRow.ticketId, { color: T.textMuted }]} numberOfLines={1}>#{ticket}</Text>
        )}

        <View style={[hRow.symbolLine, HISTORY_IOS_PLAIN && hRow.symbolLinePlain]}>
          <Text style={[hRow.symbol, HISTORY_IOS_PLAIN && hRow.symbolPlain, { color: T.text }]} numberOfLines={1} maxFontSizeMultiplier={1.35}>
            {symbol}
          </Text>

          {side ? (
            <View
              style={[
                hRow.sideBadge,
                isBuy
                  ? { backgroundColor: 'rgba(37,99,235,0.15)' }
                  : isSell
                    ? { backgroundColor: 'rgba(220,38,38,0.12)' }
                    : { backgroundColor: 'rgba(148,163,184,0.12)' },
                HISTORY_IOS_PLAIN && hRow.sideBadgePlain,
              ]}
            >
              <Text style={[hRow.sideText, HISTORY_IOS_PLAIN && hRow.sideTextPlain, { color: sideColor }]} maxFontSizeMultiplier={1.35}>
                {side}
              </Text>
            </View>
          ) : null}

          {volume ? (
            <Text
              style={[
                hRow.volume,
                HISTORY_IOS_PLAIN && hRow.volumePlain,
                { color: HISTORY_IOS_PLAIN && (isBuy || isSell) ? sideColor : T.textMuted },
              ]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.35}
            >
              {volume}
            </Text>
          ) : null}

          {statusSlot}
        </View>

        {showArrow ? (
          <View style={hRow.priceLeft}>
            <Text style={[hRow.price, HISTORY_IOS_PLAIN && hRow.pricePlain, { color: T.textSub }]} numberOfLines={1} maxFontSizeMultiplier={1.35}>
              {openText || '---'}
            </Text>
            <Ionicons name="arrow-forward-outline" size={HISTORY_IOS_PLAIN ? 12 : 14} color={T.textSub} style={hRow.arrow} />
            <Text style={[hRow.price, HISTORY_IOS_PLAIN && hRow.pricePlain, { color: T.textSub }]} numberOfLines={1} maxFontSizeMultiplier={1.35}>
              {closeText || '---'}
            </Text>
          </View>
        ) : (
          <Text style={[hRow.price, HISTORY_IOS_PLAIN && hRow.pricePlain, { color: T.textSub }]} numberOfLines={1} maxFontSizeMultiplier={1.35}>
            {priceFallback}
          </Text>
        )}
      </View>

      <View style={hRow.rightCol}>
        {profitText !== null ? (
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            maxFontSizeMultiplier={1.35}
            style={[hRow.pnl, HISTORY_IOS_PLAIN && hRow.pnlPlain, { color: (profit ?? 0) >= 0 ? T.trading.profit : T.trading.loss }]}
          >
            {profitText}
          </Text>
        ) : (
          <Text style={[hRow.timeOnly, HISTORY_IOS_PLAIN && hRow.timeOnlyPlain, { color: T.textSub }]} numberOfLines={1} maxFontSizeMultiplier={1.35}>{timeText}</Text>
        )}

        {profitText !== null && !HISTORY_IOS_PLAIN ? (
          <Text style={[hRow.dateRight, { color: T.textSub }]} numberOfLines={1}>{timeText}</Text>
        ) : null}
      </View>
    </View>
  );
}

// Compares rendered row fields so prepending one newly closed trade (or re-keying rows)
// skips re-rendering all unchanged visible rows on iOS & Android.
function areHistoryRowItemPropsEqual(
  prev: { item: HistoryRow; T?: ThemeColors; isDark?: boolean; currency: string; plainHorizontalPadding?: number },
  next: { item: HistoryRow; T?: ThemeColors; isDark?: boolean; currency: string; plainHorizontalPadding?: number },
): boolean {
  if (
    prev.T !== next.T ||
    prev.isDark !== next.isDark ||
    prev.currency !== next.currency ||
    prev.plainHorizontalPadding !== next.plainHorizontalPadding
  ) {
    return false;
  }
  const a = prev.item;
  const b = next.item;
  if (a === b) return true;
  return (
    a.id === b.id &&
    a.ticketLabel === b.ticketLabel &&
    a.line1 === b.line1 &&
    a.line2 === b.line2 &&
    a.time === b.time &&
    a.status === b.status &&
    a.recordKind === b.recordKind &&
    a.profit === b.profit &&
    a.note === b.note &&
    a.displaySymbol === b.displaySymbol &&
    a.displayLots === b.displayLots &&
    a.displayOpenPrice === b.displayOpenPrice &&
    a.displayClosePrice === b.displayClosePrice &&
    a.displayTimeWide === b.displayTimeWide &&
    a.displayShortTime === b.displayShortTime
  );
}

// One row in the list, laid out like a Trade position: ticket and symbol on the left, profit and
// time on the right. Closed positions use their own row (below); orders, deals and balance rows
// use this general row.
/**
 * Renders a generic row for historical account operations such as deposits, withdrawals, or balance adjustments.
 */
const HistoryItemRow = memo(function HistoryItemRow({
  item,
  T: propT,
  isDark: propIsDark,
  currency,
  plainHorizontalPadding = spacing.md + 12,
}: {
  item: HistoryRow;
  T?: ThemeColors;
  isDark?: boolean;
  currency: string;
  plainHorizontalPadding?: number;
}) {
  // Colors to use; dark colors when none were given.
  const T = propT ?? GDark;
  const isDark = propIsDark ?? (T === GDark);
  const isClosedPosition = item.recordKind === 'closed-position';

  // A closed trade: use the closed-position card instead.
  if (isClosedPosition) {
    return <ClosedPositionRow item={item} T={T} isDark={isDark} currency={currency} plainHorizontalPadding={plainHorizontalPadding} />;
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

  const arrowParts = item.line2.includes('→') ? item.line2.split('→') : null;

  if (HISTORY_IOS_PLAIN) {
    return (
      <View style={[
        rStyles.rowCard,
        {
          backgroundColor: isDark ? '#1E1E1E' : T.glass2,
          borderColor: T.border,
        },
        !HISTORY_IOS_PLAIN && !isDark && rStyles.cardShadowLight,
        !HISTORY_IOS_PLAIN && isDark && rStyles.cardShadowDark,

        // Mobile plain look: no card surface, shadow, or Android elevation.
        HISTORY_IOS_PLAIN && rStyles.rowCardPlain,
        HISTORY_IOS_PLAIN && getPlainRowPaddingStyle(plainHorizontalPadding),
      ]}>
        <HistoryTradeLikeBody
          T={T}
          ticket={item.ticketLabel}
          symbol={symbol}
          side={side}
          isBuy={isBuy}
          isSell={isSell}
          volume={volume}
          openText={arrowParts ? arrowParts[0].trim() : undefined}
          closeText={arrowParts ? arrowParts[1].trim() : undefined}
          priceFallback={item.line2}
          profit={profit}
          currency={currency}
          timeText={profit === null ? (item.displayShortTime ?? shortTime(item.time)) : item.time}
          statusSlot={(
            <>
              {/* Status badge (FILLED, CANCELED, ...). The iPhone look leaves out FILLED and CLOSED
                  and keeps the others (CANCELED, REJECTED, ...). */}
              {shouldShowHistoryStatus(item.status) ? (
                <View
                  style={[
                    hRow.statusBadge,
                    {
                      backgroundColor: isDark ? 'rgba(148, 163, 184, 0.08)' : T.glass1,
                      borderColor: isDark ? 'rgba(148, 163, 184, 0.16)' : T.borderSubtle,
                    },
                  ]}
                >
                  <Text style={[hRow.statusText, { color: statusColor }]}>{item.status.toUpperCase()}</Text>
                </View>
              ) : null}
            </>
          )}
        />

        {/* Deal comment — shown when present. The iPhone look leaves out the broker's automatic
            "Close #number" comment. */}
        {shouldShowHistoryNote(item.note) ? (
          <HistoryNoteLine note={item.note} T={T} />
        ) : null}
      </View>
    );
  }

  const cardBg = T.glass2;

  return (
    <View style={[
      rStyles.rowCard,
      {
        backgroundColor: isDark ? T.glass2 : cardBg,
        borderColor: isDark ? T.border : T.borderSubtle,
      },
      !isDark && rStyles.cardShadowLight,
      isDark && rStyles.cardShadowDark,
    ]}>
      <Text style={[rStyles.cornerId, { color: T.textMuted }]}>#{item.ticketLabel}</Text>
      <View style={rStyles.rowBody}>
        <View style={rStyles.rowTop}>
          <View style={rStyles.symbolLine}>
            <Text style={[rStyles.symbolText, { color: T.text }]}>{symbol}</Text>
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
            {volume ? <Text style={[rStyles.volumeText, { color: T.textMuted }]}>{volume}</Text> : null}
            {shouldShowHistoryStatus(item.status) && (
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
            )}
          </View>
          <View style={rStyles.rightCol}>
            {profit !== null ? (
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                style={[rStyles.pnlText, { color: profit >= 0 ? T.trading.profit : T.down }]}
              >
                {profit >= 0 ? '+' : ''}{profit.toFixed(2)}
              </Text>
            ) : (
              <Text style={[rStyles.timeOnly, { color: T.textSub }]}>{item.displayShortTime ?? shortTime(item.time)}</Text>
            )}
          </View>
        </View>
        <View style={rStyles.priceRow}>
          {item.line2.includes('→') ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, maxWidth: '100%' }}>
              <Text style={[rStyles.priceTrack, { color: T.textSub }]}>{item.line2.split('→')[0].trim()}</Text>
              <Ionicons name="arrow-forward-outline" size={16} color={T.textSub} />
              <Text style={[rStyles.priceTrack, { color: T.text, fontWeight: FONT_WEIGHT.medium }]}>{item.line2.split('→')[1].trim()}</Text>
            </View>
          ) : (
            <Text style={[rStyles.priceTrack, { color: T.textSub }]}>{item.line2}</Text>
          )}
          <Text style={[rStyles.timeText, { color: T.textMuted }]}>{item.time}</Text>
        </View>
        {shouldShowHistoryNote(item.note) && (
          <View style={rStyles.noteRow}>
            <Ionicons name="chatbubble-ellipses-outline" size={11} color={T.textMuted} />
            <Text style={[rStyles.noteText, { color: T.textMuted }]} numberOfLines={1}>{item.note}</Text>
          </View>
        )}
      </View>
    </View>
  );
}, areHistoryRowItemPropsEqual);

// One closed trade. On iPhone it matches a Trade position row. Android keeps the card.
const ClosedPositionRow = memo(function ClosedPositionRow({
  item,
  T,
  isDark,
  currency,
  plainHorizontalPadding = spacing.md + 12,
}: {
  item: HistoryRow;
  T: ThemeColors;
  isDark: boolean;
  currency: string;
  plainHorizontalPadding?: number;
}) {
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
  const profit = typeof item.profit === 'number' ? item.profit : 0;

  const displaySymbol = item.displaySymbol ?? fmt.symbol(symbol);
  const displayLots = item.displayLots ?? formatHistoryLots(volumeNum);
  const displayOpenPrice = item.displayOpenPrice ?? (Number.isFinite(openPrice) ? formatBackendPrice(openPrice) : '---');
  const displayClosePrice = item.displayClosePrice ?? (Number.isFinite(closePrice) ? formatBackendPrice(closePrice) : '---');
  const displayTimeWide = item.displayTimeWide ?? item.time.replace(' ', '   ');

  if (HISTORY_IOS_PLAIN) {
    return (
      <View
        style={[
          cpStyles.row,
          {
            backgroundColor: isDark ? '#1E1E1E' : T.glass2,
            borderColor: T.border,
            borderLeftColor: T.border,
          },
          !HISTORY_IOS_PLAIN && !isDark && cpStyles.shadowLight,
          !HISTORY_IOS_PLAIN && isDark && cpStyles.shadowDark,

          // Mobile plain look: no card surface, shadow, or Android elevation.
          HISTORY_IOS_PLAIN && cpStyles.rowPlain,
          HISTORY_IOS_PLAIN && getPlainRowPaddingStyle(plainHorizontalPadding),
        ]}
      >
        <HistoryTradeLikeBody
          T={T}
          ticket={item.ticketLabel}
          symbol={displaySymbol}
          side={sideLabel}
          isBuy={isBuy}
          isSell={isSell}
          volume={displayLots}
          openText={displayOpenPrice}
          closeText={displayClosePrice}
          priceFallback=""
          profit={profit}
          currency={currency}
          timeText={displayTimeWide}
        />

        {/* Optional comment line. The iPhone look leaves out the broker's automatic
            "Close #number" comment. */}
        {shouldShowHistoryNote(item.note) ? (
          <HistoryNoteLine note={item.note} T={T} />
        ) : null}
      </View>
    );
  }

  return (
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
      <Text style={[cpStyles.cornerId, { color: T.textMuted }]}>#{item.ticketLabel}</Text>
      <View style={cpStyles.body}>
        <View style={cpStyles.headerRow}>
          <View style={cpStyles.symbolLine}>
            <Text style={[cpStyles.symbol, { color: T.text }]}>{fmt.symbol(symbol)}</Text>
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
            <Text style={[cpStyles.volume, { color: T.textMuted }]}>{volumeNum.toFixed(2)}</Text>
          </View>
          <View style={cpStyles.rightCol}>
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[cpStyles.pnl, { color: profit >= 0 ? T.trading.profit : T.trading.loss }]}
            >
              {fmt.pnlPrecise(profit)} {currency}
            </Text>
          </View>
        </View>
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
          <Text style={[cpStyles.dateRight, { color: T.textSub }]}>
            {item.time.replace(' ', '   ')}
          </Text>
        </View>
        {shouldShowHistoryNote(item.note) && (
          <View style={cpStyles.noteRow}>
            <Ionicons name="chatbubble-ellipses-outline" size={11} color={T.textMuted} />
            <Text style={[cpStyles.noteText, { color: T.textMuted }]} numberOfLines={1}>{item.note}</Text>
          </View>
        )}
      </View>
    </View>
  );
}, areHistoryRowItemPropsEqual);

// Android: a small pill, icon and label on top, value below. iPhone: a plain name-and-value line,
// like a Trade account row. On iPhone the Range line is not a button.
/**
 * Reusable UI component displaying a history summary figure (range, win rate, trades, net P/L).
 */
const MetricPill = memo(function MetricPill({
  label, value, icon, tone, T, isDark, onPress,
}: {
  label: string; value: string;
  icon: keyof typeof Ionicons.glyphMap;
  tone: Tone; T: ThemeColors; isDark: boolean;
  onPress?: () => void;
}) {
  const valueStyle = [
    HISTORY_IOS_PLAIN ? mpS.iosMetricValue : mpS.metricValue,
    { color: T.text },
    tone === 'positive' && { color: T.trading.profit },
    tone === 'negative' && { color: T.down },
  ];

  if (HISTORY_IOS_PLAIN) {
    const line = (
      <>
        <Text style={[mpS.iosMetricLabel, { color: T.text }]} numberOfLines={1}>{label}</Text>
        <Text style={valueStyle} numberOfLines={1}>{value}</Text>
      </>
    );
    if (onPress) {
      return (
        <FastPressable style={mpS.iosMetricLine} onPress={onPress} latencyLabel={`history.metric.${label}`}>
          {line}
        </FastPressable>
      );
    }
    return <View style={mpS.iosMetricLine}>{line}</View>;
  }

  const cardBg = T.glass1;
  const pillStyle = [mpS.metricPill, { borderColor: isDark ? T.border : 'transparent', backgroundColor: isDark ? cardBg : T.glass1 }];
  const pillBody = (
    <>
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
      <Text style={valueStyle}>{value}</Text>
    </>
  );

  if (onPress) {
    return (
      <FastPressable style={pillStyle} onPress={onPress} latencyLabel={`history.metric.${label}`}>
        {pillBody}
      </FastPressable>
    );
  }

  return <View style={pillStyle}>{pillBody}</View>;
});

// From "date time" text, keeps only the time part (or the whole text if there is no space).
function shortTime(input: string) {
  const parts = input.split(' ');
  return parts[1] ?? input;
}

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

// Fast ASCII comparator avoiding expensive per-comparison ICU `localeCompare` on 5,000+ row sorts.
function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Parses numeric ticket labels (e.g. "#1048576" or "1048576") for O(1) numeric sorting.
function parseTicketSortKey(label: string): number {
  const cleaned = label.startsWith('#') ? label.slice(1) : label;
  if (!cleaned) return Number.NaN;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : Number.NaN;
}

// Returns the rows in the chosen order. The original list is not changed.
function sortHistoryRows<Row extends HistoryRow>(rows: Row[], sortBy: SortBy | null) {
  // No explicit sort selected: keep the order the server sent.
  if (sortBy === null) return rows;

  // Schwartzian transform: extract each sort key once in O(N) instead of O(N log N)
  // and compare with numeric/ASCII primitives (avoids ~60,000 ICU calls at 5,000 deals).
  if (sortBy === 'Profit') {
    return [...rows].sort(
      (a, b) => (b.profit ?? Number.NEGATIVE_INFINITY) - (a.profit ?? Number.NEGATIVE_INFINITY),
    );
  }

  if (sortBy === 'Volume') {
    const decorated = rows.map((row) => ({
      row,
      key: Number(row.parsedVolume ?? parseLine1(row.line1).volume) || 0,
    }));
    decorated.sort((a, b) => b.key - a.key);
    return decorated.map((d) => d.row);
  }

  if (sortBy === 'Ticket') {
    const decorated = rows.map((row) => ({
      row,
      num: parseTicketSortKey(row.ticketLabel),
      text: row.ticketLabel,
    }));
    decorated.sort((a, b) => {
      if (!Number.isNaN(a.num) && !Number.isNaN(b.num) && a.num !== b.num) {
        return a.num - b.num;
      }
      return compareAscii(a.text, b.text);
    });
    return decorated.map((d) => d.row);
  }

  // Open Time or Close Time (newest first)
  const decorated = rows.map((row) => ({
    row,
    key: sortBy === 'Open Time' ? (row.openTime ?? row.time) : (row.closeTime ?? row.time),
  }));
  decorated.sort((a, b) => compareAscii(b.key, a.key));

  return decorated.map((d) => d.row);
}

/* ─── Static layout-only stylesheets ──────────────────────────────────────── */

// Android card for orders, deals and balance rows. iPhone adds `rowCardPlain` and uses `hRow`.
const rStyles = StyleSheet.create({
  rowCard: {
    marginHorizontal: spacing.md, marginTop: spacing.sm,
    paddingTop: 18, paddingBottom: 10, paddingHorizontal: spacing.md,
    borderRadius: 16, borderWidth: 1,
  },

  // Plain mobile look (added on top of `rowCard`): no card surface, no elevation, and no line between the rows.
  rowCardPlain: {
    marginHorizontal: 0,
    marginTop: 0,
    paddingTop: 10,
    paddingBottom: 10,
    paddingHorizontal: spacing.md + 12,
    backgroundColor: 'transparent',
    borderRadius: 0,
    borderWidth: 0,
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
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
  pnlText: { maxWidth: '100%', textAlign: 'right', fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'] },
  priceRow: { marginTop: 10, flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center', justifyContent: 'space-between' },
  priceTrack: { maxWidth: '100%', flexShrink: 1, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'] },
  timeText: { maxWidth: '100%', marginLeft: 'auto', fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular, textAlign: 'right', fontVariant: ['tabular-nums'] },
  timeOnly: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'] },
  noteRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6 },
  noteText: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular, flex: 1 },
});

// Android closed-position card. iPhone adds `rowPlain` and uses `hRow`.
const cpStyles = StyleSheet.create({
  row: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    paddingTop: 18,
    paddingBottom: 10,
    paddingHorizontal: spacing.md,
    borderRadius: 16,
    borderWidth: 1,
  },

  // Plain mobile look (added on top of `row`): no card surface, no elevation, and no line between the rows.
  rowPlain: {
    marginHorizontal: 0,
    marginTop: 0,
    paddingTop: 10,
    paddingBottom: 10,
    paddingHorizontal: spacing.md + 12,
    backgroundColor: 'transparent',
    borderRadius: 0,
    borderWidth: 0,
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },

  shadowLight: Platform.OS === 'ios'
    ? {}
    : { shadowColor: '#64748B', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 1 },
  shadowDark: Platform.OS === 'ios'
    ? {}
    : { shadowColor: '#000000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.08, shadowRadius: 16, elevation: 4 },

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

// iPhone row interior, matching a Trade position. Android does not use these.
const hRow = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  headerRowPlain: { alignItems: 'center' },
  leftCol: { flex: 1, minWidth: 0, alignItems: 'flex-start', gap: 4 },
  leftColPlain: { gap: 3 },
  symbolLine: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0, alignSelf: 'stretch' },
  symbolLinePlain: { gap: 5 },
  ticketId: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'], letterSpacing: 0 },
  symbol: { fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, textTransform: 'uppercase', letterSpacing: 0, flexShrink: 1 },
  symbolPlain: {
    fontSize: FONT_SIZE.lg,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.title,
    includeFontPadding: false,
  },
  sideBadge: { borderRadius: 3, paddingHorizontal: 6, paddingVertical: 2, flexShrink: 0 },
  sideBadgePlain: { paddingHorizontal: 0, paddingVertical: 0, borderRadius: 0, backgroundColor: 'transparent' },
  sideText: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.uiSemibold, textTransform: 'lowercase', letterSpacing: 0 },
  sideTextPlain: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: LETTER_SPACING.subtle,
  },
  volume: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, flexShrink: 0 },
  volumePlain: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: LETTER_SPACING.subtle,
    fontVariant: TABULAR_NUMS,
  },
  statusBadge: { borderRadius: 3, borderWidth: 1, paddingHorizontal: 6, paddingVertical: 2, flexShrink: 0 },
  statusText: {
    fontSize: FONT_SIZE.micro,
    lineHeight: LINE_HEIGHT.micro,
    fontWeight: FONT_WEIGHT.semibold,
    textTransform: 'uppercase',
    letterSpacing: LETTER_SPACING.caps,
  },
  priceLeft: { flexDirection: 'row', alignItems: 'center', gap: 3, minWidth: 0, alignSelf: 'stretch' },
  price: { flexShrink: 1, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'] },
  pricePlain: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.regular,
    letterSpacing: LETTER_SPACING.subtle,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  arrow: { marginHorizontal: 2, flexShrink: 0 },
  rightCol: { alignItems: 'flex-end', justifyContent: 'flex-start', flexShrink: 0 },
  pnl: { minWidth: 110, maxWidth: 150, textAlign: 'right', fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'] },
  pnlPlain: {
    minWidth: 0,
    maxWidth: 200,
    fontSize: FONT_SIZE.xl,
    lineHeight: LINE_HEIGHT.xl,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.heading,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  dateRight: { marginTop: 4, textAlign: 'right', fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'] },
  timeOnly: { textAlign: 'right', fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'] },
  timeOnlyPlain: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.regular,
    letterSpacing: LETTER_SPACING.subtle,
    fontVariant: TABULAR_NUMS,
  },
  noteRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6 },
  noteText: { fontSize: FONT_SIZE.xs, lineHeight: LINE_HEIGHT.xs, fontWeight: FONT_WEIGHT.regular, flex: 1 },
});

// iPhone look: small layout changes of the list header.
const historyIosStyles = StyleSheet.create({
  // The summary lines follow Commission with the same 5px space as the detail lines above.
  metricsRow: {
    marginTop: 5,
    flexDirection: 'column',
    flexWrap: 'nowrap',
    gap: 5,
    paddingHorizontal: spacing.md,
  },

  // The "Positions" band from the Trade screen: the record name on the left, "..." on the right.
  recordBand: {
    minHeight: 34,
    marginTop: 8,
    paddingLeft: spacing.md + 12,
    paddingRight: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  recordBandTitle: {
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.semibold,
  },
  recordBandMenu: {
    width: 36,
    height: 30,
    borderRadius: 8,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

// Android pills, plus the iPhone name-and-value lines.
const mpS = StyleSheet.create({
  metricPill: { flexGrow: 1, flexShrink: 1, flexBasis: 130, minWidth: 0, minHeight: 52, borderRadius: 10, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 6, alignItems: 'center', justifyContent: 'center' },
  metricTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 4, paddingHorizontal: 2 },
  metricLabel: { marginLeft: 6, flexShrink: 1, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, textTransform: 'uppercase', letterSpacing: 0 },
  metricValue: { fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.medium, textAlign: 'center', fontVariant: ['tabular-nums'] },
  iosMetricLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    minHeight: 22,
  },
  iosMetricLabel: { flexShrink: 1, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.regular },
  iosMetricValue: { flexShrink: 0, textAlign: 'right', fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'] },
});

// Builds the screen styles that depend on the theme colors.
function createHistoryStyles(T: ThemeColors, isDark: boolean) {
  const screenBg = isDark ? '#121212' : T.bg;
  const cardBg = T.glass2;

  // Background of the balance card and the details grid.
  const accountSummaryCardBg = isDark ? '#1E1E1E' : cardBg; // Matches the app dark card tone.

  return StyleSheet.create({
    // Clip the details bleed so expanding the grid cannot cover the balance.
    list: { flex: 1, overflow: 'hidden', zIndex: 0 },

    // iOS-only sticky-hero list container (`minHeight: 0` guarantees flex viewport shrink on all iOS sizes/iPads).
    iosStickyList: { flex: 1, minHeight: 0, backgroundColor: screenBg, overflow: 'hidden', zIndex: 0 },

    // iOS-only viewport wrapper holding the scrolling list and the native-driver sticky Account Summary + Balance overlay.
    iosStickySummaryHost: {
      flex: 1,
      minHeight: 0,
      position: 'relative',
      overflow: 'hidden',
      backgroundColor: screenBg,
    },

    // iOS-only native-driver Account Summary + Balance sticky overlay:
    // - Opaque `screenBg` masks scrolled rows cleanly above the rounded top corners and behind the heading.
    // - Translates down 1:1 on pull-down overscroll (`scrollY < 0`) so Balance stays glued to Account ID/Deposit/Range,
    //   and clamps at `translateY = 0` when scrolling up (`scrollY >= 0`) so Account Summary + Balance stay pinned at the top.
    iosStickyHeroOverlay: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      zIndex: 2,
      backgroundColor: screenBg,
    },

    // Base list content container (`flexGrow: 1` on iOS keeps pull-down bounce smooth; bottom clearance is applied dynamically from BottomTabBarHeightContext).
    listContent: Platform?.OS === 'ios' ? { flexGrow: 1 } : {},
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

    // Inside the balance card: label on the left, amount and currency on the right (matches TradeScreen hero KPI scale).
    summaryTop: { minHeight: 56, paddingHorizontal: 12, paddingVertical: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'transparent', gap: 12 },
    summaryLabel: { ...TYPE.overline, marginTop: 1 },
    summaryBalanceInline: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'flex-end',
      gap: 4,
    },

    summaryBalanceValue: { minWidth: 0, flexShrink: 1, ...TYPE.kpi, textAlign: 'right' },
    balanceQuickCurrency: { fontSize: FONT_SIZE.md, lineHeight: LINE_HEIGHT.md, fontWeight: FONT_WEIGHT.medium, ...TEXT_METRICS, flexShrink: 0 },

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

    // On iOS sticky mode, tuck the fused details card 1px behind the opaque `zIndex: 2` Balance hero
    // (net content height unchanged) so fractional 2x/3x Retina scroll offsets never show a hairline seam
    // and pull-down bounce never exposes a large stretched gap.
    summaryDetailsCardIosSticky: { marginTop: -1, paddingTop: 1 },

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
    segment: { flex: 1, minWidth: 0, flexDirection: 'row', borderRadius: 8, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: T.border, backgroundColor: T.glass1 },
    segmentButton: { flex: 1, minWidth: 0, minHeight: 36, paddingVertical: 8, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
    segmentButtonWide: { flex: 1.45 },
    segmentButtonActive: { backgroundColor: isDark ? T.glass3 : T.glass2, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: isDark ? 0 : 0.05, shadowRadius: 2, elevation: 1 },
    segmentText: { fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium, textAlign: 'center' },

    // Metric pills row (it wraps to two lines on narrow screens). iPhone replaces this.
    metricsRow: { marginTop: 14, flexDirection: 'row', flexWrap: 'wrap', gap: 8 },

    // Android "Trade Records" title. iPhone does not draw this block.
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

// The iPhone versions already made, one per style set, so the work below runs once.
const historyIosPlainStyles = new WeakMap<object, ReturnType<typeof createHistoryStyles>>();

/**
 * iPhone look: gives back the same styles with the two card shells (the balance card and the
 * controls card) made see-through, with no border and no rounded corners. The controls card
 * also loses its top margin so the summary lines follow Commission. The details grid needs
 * no change here: on iOS it is not drawn at all
 * (HistoryIosDetails.tsx draws a plain list instead). On Android the styles come back untouched.
 */
function withHistoryIosPlainSurfaces(styles: ReturnType<typeof createHistoryStyles>) {
  if (!HISTORY_IOS_PLAIN) return styles;

  const cached = historyIosPlainStyles.get(styles);
  if (cached) return cached;

  const noSurface = {
    backgroundColor: 'transparent',
    borderRadius: 0,
    borderWidth: 0,
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  } as const;
  const plain = {
    ...styles,
    // Same 4px start and 22px row height + 5px gap as TradeIosLayout's Balance row.
    summaryBlock: { ...StyleSheet.flatten(styles.summaryBlock), ...noSurface, marginTop: 4 },
    summaryTop: {
      ...StyleSheet.flatten(styles.summaryTop),
      minHeight: 22,
      paddingVertical: 0,
      paddingTop: 0,
      paddingBottom: 5,
    },

    // Exact parity with TradeIosLayout's Balance row (15pt Regular label + 15pt Regular tabular
    // value, matching Account ID / Deposit / Commission / Range / Trades / Net P/L directly below).
    summaryLabel: {
      ...StyleSheet.flatten(styles.summaryLabel),
      fontSize: FONT_SIZE.lg,
      lineHeight: LINE_HEIGHT.lg,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: LETTER_SPACING.normal,
      textTransform: 'none',
      marginTop: 0,
    },
    summaryBalanceInline: {
      ...StyleSheet.flatten(styles.summaryBalanceInline),
      alignItems: 'center',
      gap: 4,
    },
    summaryBalanceValue: {
      ...StyleSheet.flatten(styles.summaryBalanceValue),
      fontSize: FONT_SIZE.lg,
      lineHeight: LINE_HEIGHT.lg,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: LETTER_SPACING.normal,
      fontVariant: TABULAR_NUMS,
    },
    balanceQuickCurrency: {
      ...StyleSheet.flatten(styles.balanceQuickCurrency),
      display: 'none',
    },

    // The "Account Summary" title above the Balance row is not shown. It is hidden through its
    // style, so the title's markup stays the same for both platforms.
    accountSummaryHeading: { ...StyleSheet.flatten(styles.accountSummaryHeading), display: 'none' },

    // The controls no longer sit inside a card. No inner padding, and no top margin, so
    // Range, Trades and Net P/L sit directly under Commission.
    topBlock: { ...StyleSheet.flatten(styles.topBlock), ...noSurface, padding: 0, paddingBottom: 0, marginTop: 0 },
  } as unknown as ReturnType<typeof createHistoryStyles>;

  historyIosPlainStyles.set(styles, plain);
  return plain;
}

// Lightweight viewport-fitted skeleton rows shown while initial History data loads.
// Keeps the screen structured with zero animated timer overhead on both Android and iOS.
const HistoryViewportSkeleton = memo(function HistoryViewportSkeleton({
  count,
  isDark,
}: {
  count: number;
  isDark: boolean;
}) {
  const barPrimary = isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(15, 23, 42, 0.08)';
  const barSecondary = isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(15, 23, 42, 0.05)';
  const rows = Array.from({ length: count }, (_, idx) => idx);
  return (
    <View style={lazyStyles.skeletonList} pointerEvents="none" accessibilityElementsHidden>
      {rows.map((idx) => (
        <View key={idx} style={lazyStyles.skeletonRow}>
          <View style={lazyStyles.skeletonLeft}>
            <View style={lazyStyles.skeletonTopLine}>
              <View style={[lazyStyles.skeletonSymbol, { backgroundColor: barPrimary, width: idx % 2 === 0 ? 74 : 62 }]} />
              <View style={[lazyStyles.skeletonTag, { backgroundColor: barSecondary }]} />
            </View>
            <View style={[lazyStyles.skeletonPrice, { backgroundColor: barSecondary, width: idx % 3 === 0 ? 128 : 112 }]} />
          </View>
          <View style={[lazyStyles.skeletonPnl, { backgroundColor: barPrimary, width: idx % 2 === 0 ? 64 : 54 }]} />
        </View>
      ))}
    </View>
  );
});

// Subtle industry-standard lazy-loading footer shown beneath the viewport slice while
// scrolling reveals more batches or background server pages continue streaming.
const HistoryLazyFooter = memo(function HistoryLazyFooter({
  visibleCount,
  totalCount,
  hasMoreRows,
  fetchingMore,
  initialVisibleCount,
  accentColor,
  mutedColor,
  loadingMoreLabel,
  recordsLabel,
}: {
  visibleCount: number;
  totalCount: number;
  hasMoreRows: boolean;
  fetchingMore: boolean;
  initialVisibleCount: number;
  accentColor: string;
  mutedColor: string;
  loadingMoreLabel: string;
  recordsLabel: string;
}) {
  if (visibleCount === 0) return null;
  if (hasMoreRows || fetchingMore) {
    return (
      <View style={lazyStyles.footerRow} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={accentColor} />
        <Text style={[lazyStyles.footerText, { color: mutedColor }]}>{loadingMoreLabel}</Text>
      </View>
    );
  }
  if (totalCount > initialVisibleCount) {
    return (
      <View style={lazyStyles.footerEndRow}>
        <Text style={[lazyStyles.footerEndText, { color: mutedColor }]}>{`${totalCount} ${recordsLabel}`}</Text>
      </View>
    );
  }
  return null;
});

const lazyStyles = StyleSheet.create({
  emptyWrap: {
    width: '100%',
    paddingTop: 12,
    paddingBottom: 16,
  },
  emptyMessageBox: {
    padding: 24,
    alignItems: 'center',
    gap: 12,
  },
  loadingBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  skeletonList: {
    width: '100%',
    paddingHorizontal: 16,
    gap: 2,
  },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
  },
  skeletonLeft: {
    gap: 6,
    flex: 1,
  },
  skeletonTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  skeletonSymbol: {
    height: 14,
    borderRadius: 5,
  },
  skeletonTag: {
    height: 12,
    width: 44,
    borderRadius: 4,
  },
  skeletonPrice: {
    height: 11,
    borderRadius: 4,
  },
  skeletonPnl: {
    height: 15,
    borderRadius: 5,
    marginLeft: 12,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
  },
  footerText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    includeFontPadding: false,
  },
  footerEndRow: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    opacity: 0.55,
  },
  footerEndText: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
});
