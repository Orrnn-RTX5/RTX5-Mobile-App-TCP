// =============================================================================
// FILE: tradeHistory.ts
//
// What this file does:
// Draws the user's trade history on the chart, like MT5 (the MetaTrader 5 trading platform) does:
// - an arrow at each buy or sell that happened (up arrow for a buy, down arrow for a sell), placed
//   at the exact price on the candle where it happened;
// - a thin line from the entry of each finished trade to its exit.
//
// Trading words: a deal is one executed buy or sell. An "in" deal opens a trade (entry), an "out"
// deal closes it (exit). A position is a trade; its ticket is its id number. Volume is the size in
// lots. One trade can be closed in parts (partial close), so one entry can match several exits.
//
// Where the data comes from, in order of trust:
// 1. Deals (the most exact source). Entries and exits are paired by position ticket and volume.
// 2. Currently open trades. They keep the entry arrow visible in the short moment after a trade
//    closes but before the server's history lists both deals.
// 3. Closed trade rows. They fill in only the trades the deals did not already cover.
// Many "signature" sets below exist only to avoid drawing the same trade twice from two sources.
//
// Events outside the loaded candles are left out; they are never pushed onto the first or last
// candle.
//
// Main pieces, in order:
// 1. Types, and readers that clean action, entry, ticket and number values from the server.
// 2. normalizeDealExecutions / normalizeOpenPositionExecutions: turn raw rows into one clean form.
// 3. pairAtomicDeals: matches each exit with earlier entries of the opposite side.
// 4. Candle timeline: finds which loaded candle an event belongs to (also for monthly candles).
// 5. buildExecutionMarker and signature helpers.
// 6. buildChartTradeHistoryOverlay: puts it all together.
//
// Used by the main overlay builder (buildPayload).
// =============================================================================

// Server data types, time helpers for candles, the symbol cleaner and overlay types.
import type { Deal } from '../../../api/deals';
import type { ClosedPosition } from '../../../api/positions';
import {
  getTimeframeSeconds,
  normalizeTimeframe,
  normalizeTimestampToSeconds,
} from '../../../domain/candles/core/timeframeUtils';
import { normalizeChartOverlaySymbol } from './symbolUtils';
import type { ChartOverlayCandle, ChartOverlayMarker, ChartOverlayTradeHistorySegment } from './types';

// A deal is a buy or a sell, and it either opens ("in") or closes ("out") a trade.
type TradeAction = 'buy' | 'sell';

type DealEntry = 'in' | 'out';

// One buy or sell in a clean form, whatever source it came from. "identity" is a unique key;
// sourceTicket is the deal's own number; positionTicket is the trade it belongs to. Time is in
// Unix seconds.
type NormalizedDealExecution = {
  identity: string;
  sourceTicket: string | null;
  positionTicket: string | null;
  symbol: string;
  action: TradeAction;
  entry: DealEntry;
  volume: number;
  price: number;
  time: number;
};

// An entry that is waiting to be matched with exits, and how much of its volume is still open.
type OpeningLot = {
  execution: NormalizedDealExecution;
  remainingVolume: number;
};

// One entry paired with one exit: this pair gets a joining line.
type MatchedExecution = {
  opening: NormalizedDealExecution;
  closing: NormalizedDealExecution;
};

// The open times of all loaded candles (sorted), the normal length of one candle in seconds, and
// whether candles are monthly (months have different lengths).
type CandleTimeline = {
  times: number[];
  expectedDurationSeconds: number;
  isMonthly: boolean;
};

/**
 * What the builder needs: chart symbol and timeframe, the loaded candles, the open trades, deals,
 * closed trade rows and the buy and sell colours.
 */
export type BuildChartTradeHistoryOverlayInput = {
  chartSymbol: string;
  chartTimeframe: string;
  candles: ChartOverlayCandle[];
  openPositions?: readonly ChartTradeHistoryOpenPosition[] | null;
  deals?: readonly Deal[] | null;
  closedPositions?: readonly ClosedPosition[] | null;
  buyColor: string;
  sellColor: string;
};

// The fields read from an open trade. Both app-style names and raw server names are accepted.
/**
 * Small structural contract used for the currently-open-position fallback.
 * Runtime chart positions use the camelCase fields; raw broker rows may use
 * the snake_case aliases.
 */
export type ChartTradeHistoryOpenPosition = {
  id?: string | number;
  ticket?: string | number;
  symbol: string;
  side: string;
  openPrice?: number;
  price_open?: number;
  openTime?: string | number | Date;
  time_create?: string | number | Date;
  volume?: number;
};

/**
 * The result: arrows and joining lines.
 */
export type ChartTradeHistoryOverlay = {
  markers: ChartOverlayMarker[];
  tradeHistorySegments: ChartOverlayTradeHistorySegment[];
};

// A tiny amount: volumes smaller than this count as zero (avoids rounding noise).
const VOLUME_EPSILON = 1e-9;

// Match the open trade line thickness (`1px * scaleY(0.55)` = 0.55 CSS px)
// so open-to-close history connectors have the exact same sleek size as open trade lines.
const TRADE_HISTORY_CONNECTOR_LINE_WIDTH = 0.55;

/**
 * Screen-space pixel threshold used to collapse stacked/overlapping trade history
 * connector lines and execution arrows (for example, 50 trades opened at 45000 and
 * closed together at 46000) into one crisp line and arrow pair. When the user zooms
 * in so distinct trades separate beyond this gap, each renders individually again.
 */
export const TRADE_HISTORY_SEGMENT_OVERLAP_PX = 8;
export const TRADE_HISTORY_ARROW_OVERLAP_PX = 8;

// Bounds on how much trade history one chart symbol may hold and draw. Older
// deals, arrows and lines past these counts are dropped so a long account
// history cannot grow chart memory without limit.
export const MAX_CHART_TRADE_HISTORY_DEALS_PER_SYMBOL = 2_000;
export const MAX_CHART_TRADE_HISTORY_MARKERS = 600;
export const MAX_CHART_TRADE_HISTORY_SEGMENTS = 300;

export type RenderedTradeHistorySegmentBounds = {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  color: string;
};

export type RenderedTradeHistoryArrowPoint = {
  x: number;
  y: number;
  shape: string;
  color: string;
};

/**
 * Returns `true` when `candidate` visually overlaps an already-drawn connector of the
 * same side/color within `tolerancePx` at both endpoints.
 */
export const isOverlappingTradeHistorySegment = (
  candidate: RenderedTradeHistorySegmentBounds,
  accepted: readonly RenderedTradeHistorySegmentBounds[],
  tolerancePx: number = TRADE_HISTORY_SEGMENT_OVERLAP_PX,
): boolean => {
  for (let i = 0; i < accepted.length; i += 1) {
    const prev = accepted[i];
    if (
      prev.color === candidate.color
      && Math.abs(candidate.fromX - prev.fromX) <= tolerancePx
      && Math.abs(candidate.fromY - prev.fromY) <= tolerancePx
      && Math.abs(candidate.toX - prev.toX) <= tolerancePx
      && Math.abs(candidate.toY - prev.toY) <= tolerancePx
    ) {
      return true;
    }
  }
  return false;
};

/**
 * Returns `true` when `candidate` visually overlaps an already-drawn execution arrow
 * of the same shape and color within `tolerancePx`.
 */
export const isOverlappingTradeHistoryArrow = (
  candidate: RenderedTradeHistoryArrowPoint,
  accepted: readonly RenderedTradeHistoryArrowPoint[],
  tolerancePx: number = TRADE_HISTORY_ARROW_OVERLAP_PX,
): boolean => {
  for (let i = 0; i < accepted.length; i += 1) {
    const prev = accepted[i];
    if (
      prev.shape === candidate.shape
      && prev.color === candidate.color
      && Math.abs(candidate.x - prev.x) <= tolerancePx
      && Math.abs(candidate.y - prev.y) <= tolerancePx
    ) {
      return true;
    }
  }
  return false;
};

// A number above zero, or null.
const toFinitePositiveNumber = (value: unknown): number | null => {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
};

// A ticket number as whole-number text, or null when it is missing or not above zero.
const toPositiveIdentifier = (value: unknown): string | null => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return String(Math.trunc(numeric));
};

// Reads "buy" or "sell" from the different texts servers send (for example "DEAL_BUY"). Anything
// else (for example a balance row) gives null.
const normalizeAction = (value: unknown): TradeAction | null => {
  const normalized = String(value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (normalized === 'buy' || normalized === 'deal_buy') return 'buy';
  if (normalized === 'sell' || normalized === 'deal_sell') return 'sell';

  return null;
};

// Reads whether a deal opens ("in") or closes ("out") a trade. "Out by" (closing one trade with an
// opposite one) also counts as closing. Anything else gives null.
const normalizeEntry = (value: unknown): DealEntry | null => {
  const normalized = String(value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (normalized === 'in' || normalized === 'entry_in' || normalized === 'deal_entry_in') {
    return 'in';
  }

  // All the ways servers have written "closing deal".
  if (
    normalized === 'out'
    || normalized === 'out_by'
    || normalized === 'entry_out'
    || normalized === 'entry_out_by'
    || normalized === 'deal_entry_out'
    || normalized === 'deal_entry_out_by'
  ) {
    return 'out';
  }

  return null;
};

// Buy becomes sell and sell becomes buy (a buy trade is closed by a sell deal).
const oppositeAction = (action: TradeAction): TradeAction =>
  action === 'buy' ? 'sell' : 'buy';

// A number as text for use inside a key.
const numberIdentity = (value: number): string => {
  // Converting through Number gives equivalent numeric payloads (for example,
  // 1.1000 and 1.1) the same deterministic execution identity.
  return String(value);
};

// A unique key for a deal: its own ticket when it has one. Otherwise a key made from all its
// details, so the same deal still gets the same key every time.
const buildDealIdentity = (
  sourceTicket: string | null,
  positionTicket: string | null,
  symbol: string,
  action: TradeAction,
  entry: DealEntry,
  time: number,
  price: number,
  volume: number,
): string => {
  // The deal has its own number: that is enough.
  if (sourceTicket) return `deal-${sourceTicket}`;

  // No number: join trade ticket, symbol, side, entry/exit, time, price and volume.
  return [
    'deal-no-ticket',
    positionTicket ?? 'no-position',
    symbol,
    action,
    entry,
    time,
    numberIdentity(price),
    numberIdentity(volume),
  ].join('-');
};

// Sort order for deals: by time, then by ticket number (deals without a ticket last), then entries
// before exits, then by key so the order is always the same.
const compareNormalizedExecutions = (
  left: NormalizedDealExecution,
  right: NormalizedDealExecution,
): number => {
  if (left.time !== right.time) return left.time - right.time;
  const leftTicket = Number(left.sourceTicket ?? Number.MAX_SAFE_INTEGER);
  const rightTicket = Number(right.sourceTicket ?? Number.MAX_SAFE_INTEGER);
  if (leftTicket !== rightTicket) return leftTicket - rightTicket;
  if (left.entry !== right.entry) return left.entry === 'in' ? -1 : 1;

  return left.identity.localeCompare(right.identity);
};

// Turns raw deals into clean executions for this chart's symbol only, removes duplicates and sorts
// them by time.
const normalizeDealExecutions = (
  deals: readonly Deal[],
  normalizedChartSymbol: string,
): NormalizedDealExecution[] => {
  const uniqueExecutions = new Map<string, NormalizedDealExecution>();

  deals.forEach((deal) => {
    // Read the deal's fields in a forgiving way (servers send different shapes).
    const record = deal as unknown as Record<string, unknown>;
    if (record.canceled === true || record.cancelled === true) {
      return;
    }
    // Other-symbol deals are the common case in an unfiltered deal list, so
    // reject them before spending work on action, entry, volume, price and time.
    if (normalizeChartOverlaySymbol(String(record.symbol ?? '')) !== normalizedChartSymbol) {
      return;
    }
    // The symbol was just proven equal to the chart symbol.
    const symbol = normalizedChartSymbol;
    const action = normalizeAction(record.action);
    const entry = normalizeEntry(record.entry);
    const volume = toFinitePositiveNumber(record.volume);
    const price = toFinitePositiveNumber(record.price);
    const time = normalizeTimestampToSeconds(record.time);

    // Skip rows that are not real buys or sells (for example deposits) or that
    // miss a volume, price or time.
    if (
      !action
      || !entry
      || volume === null
      || price === null
      || time === null
    ) {
      return;
    }

    // The deal's number and the trade it belongs to, then its unique key.
    const sourceTicket = toPositiveIdentifier(record.ticket);
    const positionTicket = toPositiveIdentifier(record.position_ticket);
    const identity = buildDealIdentity(
      sourceTicket,
      positionTicket,
      symbol,
      action,
      entry,
      time,
      price,
      volume,
    );

    // Keep only the first copy of each deal.
    // Broker pagination can repeat the boundary deal. Keeping a single stable
    // execution prevents duplicate arrows and duplicate connector segments.
    if (!uniqueExecutions.has(identity)) {
      // Store the clean form of the deal.
      uniqueExecutions.set(identity, {
        identity,
        sourceTicket,
        positionTicket,
        symbol,
        action,
        entry,
        volume,
        price,
        time,
      });
    }
  });

  // All unique deals, oldest first. A symbol with a very long history keeps
  // only its newest deals so memory stays bounded.
  const sorted = [...uniqueExecutions.values()].sort(compareNormalizedExecutions);
  return sorted.length > MAX_CHART_TRADE_HISTORY_DEALS_PER_SYMBOL
    ? sorted.slice(sorted.length - MAX_CHART_TRADE_HISTORY_DEALS_PER_SYMBOL)
    : sorted;
};

// Turns the currently open trades of this symbol into clean "in" executions (their entry), so the
// entry arrow can be drawn even when the deal list does not have it yet.
const normalizeOpenPositionExecutions = (
  openPositions: readonly ChartTradeHistoryOpenPosition[],
  normalizedChartSymbol: string,
): NormalizedDealExecution[] => openPositions
  .map((position): NormalizedDealExecution | null => {
    const record = position as ChartTradeHistoryOpenPosition;
    const symbol = normalizeChartOverlaySymbol(String(record.symbol ?? ''));
    const side = normalizeAction(record.side);
    const openPrice = toFinitePositiveNumber(record.openPrice ?? record.price_open);
    const openTime = normalizeTimestampToSeconds(record.openTime ?? record.time_create);

    // Skip trades of other symbols or without side, open price or open time.
    if (
      symbol !== normalizedChartSymbol
      || !side
      || openPrice === null
      || openTime === null
    ) {
      return null;
    }

    // Build the entry from the trade. It has no deal number of its own.
    const positionTicket = toPositiveIdentifier(record.id ?? record.ticket);

    // The entry as a clean execution. Volume is 0 when the trade does not say.
    return {
      identity: [
        'position-open',
        positionTicket ?? 'no-position',
        symbol,
        side,
        openTime,
        numberIdentity(openPrice),
      ].join('-'),
      sourceTicket: null,
      positionTicket,
      symbol,
      action: side,
      entry: 'in',
      volume: toFinitePositiveNumber(record.volume) ?? 0,
      price: openPrice,
      time: openTime,
    };
  })

  // Drop the skipped trades and sort the rest by time.
  .filter((execution): execution is NormalizedDealExecution => execution !== null)
  .sort(compareNormalizedExecutions);

// Can this waiting entry be closed by this exit? It must still have open volume, the same symbol,
// and the opposite side. In strict mode both must have the same position ticket.
const isEligibleOpening = (
  lot: OpeningLot,
  closing: NormalizedDealExecution,
  requireExactPosition: boolean,
): boolean => {
  // Already fully closed, other symbol, or same side: no match.
  if (lot.remainingVolume <= VOLUME_EPSILON) return false;
  if (lot.execution.symbol !== closing.symbol) return false;
  if (lot.execution.action !== oppositeAction(closing.action)) return false;

  // Strict mode: the exit must name a trade, and it must be this one.
  if (requireExactPosition) {
    return Boolean(
      closing.positionTicket
      && lot.execution.positionTicket === closing.positionTicket,
    );
  }

  // A ticketed close must never consume a different ticketed position. It may
  // still use a no-ticket entry when the broker omitted the entry's link.
  return !closing.positionTicket || !lot.execution.positionTicket;
};

// Uses up the volume of an exit against waiting entries, oldest first (first in, first out). Each
// entry touched gives a match. Returns the exit volume still not matched.
const consumeOpeningLots = (
  openings: OpeningLot[],
  closing: NormalizedDealExecution,
  remainingCloseVolume: number,
  requireExactPosition: boolean,
  matches: MatchedExecution[],
): number => {
  let remaining = remainingCloseVolume;
  for (const lot of openings) {
    // The whole exit is matched: stop. Skip entries that are not allowed to match.
    if (remaining <= VOLUME_EPSILON) break;
    if (!isEligibleOpening(lot, closing, requireExactPosition)) continue;

    // Take as much as both have, record the pair, and lower both remaining volumes.
    const matchedVolume = Math.min(remaining, lot.remainingVolume);
    if (matchedVolume <= VOLUME_EPSILON) continue;
    matches.push({ opening: lot.execution, closing });
    lot.remainingVolume -= matchedVolume;
    remaining -= matchedVolume;
  }

  return remaining;
};

// Walks through all executions in time order. Entries are kept as waiting lots. Each exit is first
// matched to entries of the same trade ticket; any rest is matched to entries without a ticket
// link. Returns the matched pairs and all entries with their left-over volume.
const pairAtomicDeals = (
  executions: NormalizedDealExecution[],
): { matches: MatchedExecution[]; openings: OpeningLot[] } => {
  const openings: OpeningLot[] = [];
  const matches: MatchedExecution[] = [];

  executions.forEach((execution) => {
    // An entry: remember it with its full volume.
    if (execution.entry === 'in') {
      openings.push({ execution, remainingVolume: execution.volume });
      return;
    }

    // An exit: match by ticket first, then the loose rule for any volume still left.
    let remaining = execution.volume;
    if (execution.positionTicket) {
      remaining = consumeOpeningLots(openings, execution, remaining, true, matches);
    }

    if (remaining > VOLUME_EPSILON) {
      consumeOpeningLots(openings, execution, remaining, false, matches);
    }
  });

  return { matches, openings };
};

// Collects the open time of every loaded candle (no duplicates, oldest first) together with the
// normal candle length for this timeframe.
const buildCandleTimeline = (
  candles: readonly ChartOverlayCandle[],
  timeframe: string,
): CandleTimeline => {
  const times = [...new Set(candles
    .map((candle) => normalizeTimestampToSeconds(candle.time))
    .filter((time): time is number => time !== null))]
    .sort((left, right) => left - right);

  // The candle length comes from the timeframe (M1, H1, D1, MN...).
  return {
    times,
    expectedDurationSeconds: getTimeframeSeconds(timeframe),
    isMonthly: normalizeTimeframe(timeframe) === 'MN',
  };
};

// When a candle normally ends. For most timeframes this is open time plus the candle length.
// Monthly candles end at the start of the next real calendar month.
const resolveExpectedCandleEnd = (
  candleTime: number,
  timeline: CandleTimeline,
): number => {
  // Not monthly: fixed length.
  if (!timeline.isMonthly) {
    return candleTime + timeline.expectedDurationSeconds;
  }

  // Find the month start (previous, this or next month) closest to the candle's open time. The
  // small difference is the broker's time offset.
  // A month is 28..31 days, so a flat 30-day tail boundary can both hide a
  // January-31 execution and incorrectly pull a March execution into February.
  // Infer the broker's small UTC/session offset from the nearest month start,
  // then carry that same offset to the next real calendar-month boundary.
  const candleDate = new Date(candleTime * 1_000);
  const year = candleDate.getUTCFullYear();
  const month = candleDate.getUTCMonth();
  const candidateMonthStarts = [
    Date.UTC(year, month - 1, 1) / 1_000,
    Date.UTC(year, month, 1) / 1_000,
    Date.UTC(year, month + 1, 1) / 1_000,
  ];

  // Pick the closest of the three month starts.
  let nearestMonthStart = candidateMonthStarts[0];
  for (let index = 1; index < candidateMonthStarts.length; index += 1) {
    if (
      Math.abs(candidateMonthStarts[index] - candleTime)
      < Math.abs(nearestMonthStart - candleTime)
    ) {
      nearestMonthStart = candidateMonthStarts[index];
    }
  }

  // The candle ends at the next month start plus the same offset.
  const nearestDate = new Date(nearestMonthStart * 1_000);
  const nextMonthStart = Date.UTC(
    nearestDate.getUTCFullYear(),
    nearestDate.getUTCMonth() + 1,
    1,
  ) / 1_000;

  return nextMonthStart + (candleTime - nearestMonthStart);
};

// Finds the loaded candle that a buy or sell belongs to and returns its open time. Returns null
// when the event is outside the loaded candles (too old, or in a gap such as a weekend).
const alignExecutionToLoadedCandle = (
  executionTime: number,
  timeline: CandleTimeline,
): number | null => {
  // No candles or no valid time.
  if (!timeline.times.length || !Number.isFinite(executionTime)) return null;

  // Binary search (halving the list each step) for the newest candle that opened at or before the
  // event.
  // Broker sessions are allowed to shift a candle away from the canonical UTC
  // boundary. Find the latest real loaded candle at or before the execution,
  // then verify that the execution is still inside that candle's actual
  // interval. This works for M1 through monthly data without ever snapping an
  // event onto a future candle or across a closed-market history gap.
  let low = 0;
  let high = timeline.times.length - 1;
  let candidateIndex = -1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (timeline.times[middle] <= executionTime) {
      candidateIndex = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  // The event happened before the first loaded candle.
  if (candidateIndex < 0) return null;

  // Find where that candle ends: at the next candle when the next one starts at a normal distance,
  // otherwise at its expected end (so a market gap does not stretch the candle).
  const candleTime = timeline.times[candidateIndex];
  const nextCandleTime = timeline.times[candidateIndex + 1];
  const expectedEnd = resolveExpectedCandleEnd(candleTime, timeline);
  const nextGap = nextCandleTime === undefined ? null : nextCandleTime - candleTime;
  const hasPlausibleNextBoundary = nextGap !== null
    && nextGap > 0
    && nextGap <= timeline.expectedDurationSeconds * 1.5;

  const candleEnd = hasPlausibleNextBoundary ? nextCandleTime : expectedEnd;

  // The event is inside this candle.
  if (executionTime < candleEnd) return candleTime;

  // It is the newest candle: allow some extra time (15 candles or at least 4 hours), because a
  // fresh trade can arrive before the next candle exists on the chart.
  if (nextCandleTime === undefined && !timeline.isMonthly) {
    // Live executions or broker-clock timestamps can arrive slightly ahead of
    // the latest loaded bar before the next quote tick opens a new candle.
    const liveTailGraceSeconds = Math.max(timeline.expectedDurationSeconds * 15, 4 * 60 * 60);
    if (executionTime < candleEnd + liveTailGraceSeconds) {
      return candleTime;
    }
  }

  // The event falls in a gap between candles: do not draw it.
  return null;
};

// Builds the arrow for one buy or sell: an up arrow in the buy colour under the price for a buy, a
// down arrow in the sell colour above the price for a sell.
const buildExecutionMarker = (
  execution: NormalizedDealExecution,
  role: 'open' | 'close',
  alignedTime: number,
  buyColor: string,
  sellColor: string,
): ChartOverlayMarker => {
  // The arrow id includes "open" or "close" and the execution key, so it is unique and stable.
  const isBuy = execution.action === 'buy';

  return {
    id: `trade-history-${role}-${execution.identity}`,
    time: alignedTime,
    price: execution.price,
    position: isBuy ? 'atPriceBottom' : 'atPriceTop',
    shape: isBuy ? 'arrowUp' : 'arrowDown',
    color: isBuy ? buyColor : sellColor,
    size: 2,
  };
};

// Key for a whole trade (side, open time and price, close time and price). Used to see that a
// closed trade row is the same trade the deals already showed.
const fallbackTradeSignature = (
  side: TradeAction,
  openTime: number,
  openPrice: number,
  closeTime: number,
  closePrice: number,
): string => [
  side,
  openTime,
  numberIdentity(openPrice),
  closeTime,
  numberIdentity(closePrice),
].join('|');

// Key for an entry including its trade ticket.
const fallbackOpeningSignature = (
  positionTicket: string | null,
  side: TradeAction,
  openTime: number,
  openPrice: number,
): string => [positionTicket ?? 'no-position', side, openTime, numberIdentity(openPrice)].join('|');

// Key for an entry by side, time and price only (for rows without a ticket).
const fallbackOpeningLocationSignature = (
  side: TradeAction,
  openTime: number,
  openPrice: number,
): string => [side, openTime, numberIdentity(openPrice)].join('|');

// Key for one exit of a trade (ticket, side, close time and price).
const positionCloseSignature = (
  positionTicket: string,
  side: TradeAction,
  closeTime: number,
  closePrice: number,
): string => [positionTicket, side, closeTime, numberIdentity(closePrice)].join('|');

// Key for a connector segment's exact chart geometry (side colour + entry candle/price + exit
// candle/price). Multiple bulk trades opened and closed at the exact same candle and price share
// one clean connector instead of stacking N identical lines on top of each other.
const segmentGeometrySignature = (
  color: string,
  fromTime: number,
  fromPrice: number,
  toTime: number,
  toPrice: number,
): string => [
  color,
  fromTime,
  numberIdentity(fromPrice),
  toTime,
  numberIdentity(toPrice),
].join('|');

// Sorts arrows by time, then price, then id; and lines by start time, end time, then id. A fixed
// order means the same data always gives the same result, so the chart is not redrawn for nothing.
// After sorting, only the newest arrows and lines are kept so the drawn result stays bounded.
const sortOverlayResult = (result: ChartTradeHistoryOverlay): ChartTradeHistoryOverlay => {
  const markers = result.markers.sort((left, right) => {
    if (left.time !== right.time) return left.time - right.time;
    const leftPrice = left.price ?? 0;
    const rightPrice = right.price ?? 0;
    if (leftPrice !== rightPrice) return leftPrice - rightPrice;

    return left.id.localeCompare(right.id);
  });

  // Lines: by start time, then end time, then id.
  const segments = result.tradeHistorySegments.sort((left, right) => {
    if (left.fromTime !== right.fromTime) return left.fromTime - right.fromTime;
    if (left.toTime !== right.toTime) return left.toTime - right.toTime;
    return left.id.localeCompare(right.id);
  });

  return {
    markers: markers.length > MAX_CHART_TRADE_HISTORY_MARKERS
      ? markers.slice(markers.length - MAX_CHART_TRADE_HISTORY_MARKERS)
      : markers,
    tradeHistorySegments: segments.length > MAX_CHART_TRADE_HISTORY_SEGMENTS
      ? segments.slice(segments.length - MAX_CHART_TRADE_HISTORY_SEGMENTS)
      : segments,
  };
};

// Builds all trade history arrows and joining lines for this chart.
/**
 * Builds MT5-style execution arrows and ultra-thin solid entry-to-exit paths.
 *
 * Atomic deals are the source of truth when a completed pair is available.
 * Closed-position rows fill only positions for which the deal feed did not
 * provide a usable pair. Events outside the currently loaded candle range are
 * omitted rather than snapped onto the first or last visible candle.
 */
export const buildChartTradeHistoryOverlay = ({
  chartSymbol,
  chartTimeframe,
  candles,
  openPositions = [],
  deals = [],
  closedPositions = [],
  buyColor,
  sellColor,
}: BuildChartTradeHistoryOverlayInput): ChartTradeHistoryOverlay => {
  // No candles, no symbol, or no usable candle times: nothing can be placed.
  if (!candles.length) return { markers: [], tradeHistorySegments: [] };

  const normalizedChartSymbol = normalizeChartOverlaySymbol(chartSymbol);
  if (!normalizedChartSymbol) return { markers: [], tradeHistorySegments: [] };

  const timeline = buildCandleTimeline(candles, chartTimeframe);
  if (timeline.times.length === 0) return { markers: [], tradeHistorySegments: [] };

  // The result, plus id and exact-geometry sets that stop duplicate/overlapping lines from stacking.
  const result: ChartTradeHistoryOverlay = { markers: [], tradeHistorySegments: [] };
  const markerIds = new Set<string>();
  const segmentIds = new Set<string>();
  const segmentGeometryKeys = new Set<string>();

  // Sets of keys that remember which entries, exits and whole trades are already covered by deals.
  // The closed trade rows later check these sets to avoid drawing the same trade again.
  const pairedPositionCloseSignatures = new Set<string>();
  const pairedOpeningSignatures = new Set<string>();
  const pairedOpeningLocationSignatures = new Set<string>();
  const pairedNoTicketOpeningLocationSignatures = new Set<string>();
  const atomicOpeningPositionTickets = new Set<string>();
  const pairedFallbackSignatures = new Set<string>();

  // Clean deals for this symbol, oldest first.
  const normalizedDeals = normalizeDealExecutions(deals ?? [], normalizedChartSymbol);

  // Remember every entry deal: by its trade ticket when it has one, else by its side, time and
  // price.
  normalizedDeals.forEach((execution) => {
    if (execution.entry !== 'in') return;
    const locationSignature = fallbackOpeningLocationSignature(
      execution.action,
      execution.time,
      execution.price,
    );

    // With a ticket: remember the ticket. Without: remember side, time and price.
    if (execution.positionTicket) {
      atomicOpeningPositionTickets.add(execution.positionTicket);
    } else {
      pairedNoTicketOpeningLocationSignatures.add(locationSignature);
    }

    // Remember the entry by ticket key and by place.
    pairedOpeningSignatures.add(fallbackOpeningSignature(
      execution.positionTicket,
      execution.action,
      execution.time,
      execution.price,
    ));

    pairedOpeningLocationSignatures.add(locationSignature);
  });

  // Entries from open trades, kept only when the deals do not already contain that entry.
  // Keep the live-position opening as a temporary execution source. This is
  // what preserves the entry arrow during the close handoff when the position
  // disappears before the broker's history endpoint publishes both deals.
  const retainedOpeningExecutions = normalizeOpenPositionExecutions(
    openPositions ?? [],
    normalizedChartSymbol,
  ).filter((execution) => {
    const locationSignature = fallbackOpeningLocationSignature(
      execution.action,
      execution.time,
      execution.price,
    );

    // A ticket-less entry deal at the same side, time and price exists: skip.
    if (pairedNoTicketOpeningLocationSignatures.has(locationSignature)) {
      return false;
    }

    // With a ticket: keep only when no entry deal has that ticket. Without: keep only when no
    // entry deal sits at the same side, time and price.
    return execution.positionTicket
      ? !atomicOpeningPositionTickets.has(execution.positionTicket)
      : !pairedOpeningLocationSignatures.has(locationSignature);
  });

  // Remember these entries too.
  retainedOpeningExecutions.forEach((execution) => {
    pairedOpeningSignatures.add(fallbackOpeningSignature(
      execution.positionTicket,
      execution.action,
      execution.time,
      execution.price,
    ));

    // Also by place (side, time and price).
    pairedOpeningLocationSignatures.add(fallbackOpeningLocationSignature(
      execution.action,
      execution.time,
      execution.price,
    ));
  });

  // Pair all exits with entries (deals plus kept open trade entries), in time order.
  const { matches: atomicMatches, openings: pairedOpeningLots } = pairAtomicDeals(
    [...normalizedDeals, ...retainedOpeningExecutions].sort(compareNormalizedExecutions),
  );

  // Sort trades into "fully closed" and "still partly open". A trade counts as fully closed only
  // when every one of its entries has no volume left.
  const fullyClosedPositionTickets = new Set<string>();
  const partiallyOpenPositionTickets = new Set<string>();
  const fullyClosedNoTicketOpeningLocations = new Set<string>();
  const partiallyOpenNoTicketOpeningLocations = new Set<string>();
  pairedOpeningLots.forEach((lot) => {
    const isFullyClosed =
      lot.execution.volume > VOLUME_EPSILON && lot.remainingVolume <= VOLUME_EPSILON;

    // Entries with a ticket are grouped by ticket. One open entry is enough to mark it partly
    // open.
    if (lot.execution.positionTicket) {
      if (isFullyClosed && !partiallyOpenPositionTickets.has(lot.execution.positionTicket)) {
        fullyClosedPositionTickets.add(lot.execution.positionTicket);
      } else {
        partiallyOpenPositionTickets.add(lot.execution.positionTicket);
        fullyClosedPositionTickets.delete(lot.execution.positionTicket);
      }

      return;
    }

    // Entries without a ticket are grouped by side, time and price instead.
    const locationSignature = fallbackOpeningLocationSignature(
      lot.execution.action,
      lot.execution.time,
      lot.execution.price,
    );

    // Same rule as for tickets: one open entry at this place makes it partly open.
    if (isFullyClosed && !partiallyOpenNoTicketOpeningLocations.has(locationSignature)) {
      fullyClosedNoTicketOpeningLocations.add(locationSignature);
    } else {
      partiallyOpenNoTicketOpeningLocations.add(locationSignature);
      fullyClosedNoTicketOpeningLocations.delete(locationSignature);
    }
  });

  // An arrow for every deal on a loaded candle, open or closed. Like MT5, the entry arrow shows as
  // soon as the entry exists; the exit arrow and the line come later.
  // An execution arrow does not depend on the trade being closed. MT5 paints
  // the entry arrow as soon as an entry_in deal exists, then adds the exit
  // arrow and connector later. Pairing below is therefore only responsible
  // for finite entry-to-exit connector geometry.
  normalizedDeals.forEach((execution) => {
    const alignedTime = alignExecutionToLoadedCandle(execution.time, timeline);

    // The deal is outside the loaded candles: no arrow.
    if (alignedTime === null) return;
    const marker = buildExecutionMarker(
      execution,
      execution.entry === 'in' ? 'open' : 'close',
      alignedTime,
      buyColor,
      sellColor,
    );

    // Add the arrow only once.
    if (!markerIds.has(marker.id)) {
      markerIds.add(marker.id);
      result.markers.push(marker);
    }
  });

  // Entry arrows for open trades whose entry deal is not in the list yet.
  retainedOpeningExecutions.forEach((execution) => {
    const alignedTime = alignExecutionToLoadedCandle(execution.time, timeline);
    if (alignedTime === null) return;

    // An "open" arrow on the entry candle, added once.
    const marker = buildExecutionMarker(
      execution,
      'open',
      alignedTime,
      buyColor,
      sellColor,
    );

    if (!markerIds.has(marker.id)) {
      markerIds.add(marker.id);
      result.markers.push(marker);
    }
  });

  // For each matched entry and exit: remember the trade in the key sets, then draw the joining
  // line.
  atomicMatches.forEach(({ opening, closing }) => {
    // The candles of the entry and the exit, and the trade's ticket (from either side).
    const openingTime = alignExecutionToLoadedCandle(opening.time, timeline);
    const closingTime = alignExecutionToLoadedCandle(closing.time, timeline);
    const positionTicket = opening.positionTicket ?? closing.positionTicket;

    // Remember this exit of this trade.
    if (positionTicket) {
      pairedPositionCloseSignatures.add(positionCloseSignature(
        positionTicket,
        opening.action,
        closing.time,
        closing.price,
      ));
    }

    // Remember the entry (with and without ticket) and the whole trade.
    pairedOpeningSignatures.add(fallbackOpeningSignature(
      positionTicket,
      opening.action,
      opening.time,
      opening.price,
    ));

    pairedOpeningLocationSignatures.add(fallbackOpeningLocationSignature(
      opening.action,
      opening.time,
      opening.price,
    ));

    // And the whole trade (entry and exit together).
    pairedFallbackSignatures.add(fallbackTradeSignature(
      opening.action,
      opening.time,
      opening.price,
      closing.time,
      closing.price,
    ));

    // Entry or exit is outside the loaded candles: no line (a line must have both ends).
    if (openingTime === null || closingTime === null) return;

    // Add the line once per unique ticket pair and unique (color, entry, exit) chart geometry,
    // so bulk trades opened and closed at the exact same price render one clean line.
    const segmentId = `trade-history-segment-${opening.identity}-${closing.identity}`;
    const segmentColor = opening.action === 'buy' ? buyColor : sellColor;
    const geometryKey = segmentGeometrySignature(
      segmentColor,
      openingTime,
      opening.price,
      closingTime,
      closing.price,
    );
    if (segmentIds.has(segmentId) || segmentGeometryKeys.has(geometryKey)) return;
    segmentIds.add(segmentId);
    segmentGeometryKeys.add(geometryKey);

    // The line goes from the entry candle and price to the exit candle and price.
    result.tradeHistorySegments.push({
      id: segmentId,
      fromTime: openingTime,
      fromPrice: opening.price,
      toTime: closingTime,
      toPrice: closing.price,
      color: segmentColor,
      lineWidth: TRADE_HISTORY_CONNECTOR_LINE_WIDTH,
    });
  });

  // Now the closed trade rows. They only fill in trades the deals did not cover.
  const fallbackRows = new Set<string>();
  (closedPositions ?? []).forEach((position) => {
    // Read the row in a forgiving way: symbol, side, prices and times.
    const record = position as unknown as Record<string, unknown>;
    const symbol = normalizeChartOverlaySymbol(String(record.symbol ?? ''));
    const side = normalizeAction(record.side);
    const openPrice = toFinitePositiveNumber(record.price_open);

    // Close price, or the last known price when no close price was sent.
    const closePrice = toFinitePositiveNumber(record.price_close ?? record.price_current);
    const openTime = normalizeTimestampToSeconds(record.time_create);

    // Some broker history adapters expose the terminal close moment only as
    // time_update. Prefer the dedicated close field, then use that documented
    // ClosedPosition fallback so a valid completed trade is not discarded.
    const rawCloseTime = normalizeTimestampToSeconds(record.time_close)
      ?? normalizeTimestampToSeconds(record.time_update);

    // A close time up to 60 seconds before the open time is clock noise: use the open time
    // instead.
    const closeTime =
      rawCloseTime !== null && openTime !== null && rawCloseTime < openTime && openTime - rawCloseTime <= 60
        ? openTime
        : rawCloseTime;

    // Skip rows for other symbols, rows missing a needed value, and rows closing before they
    // opened.
    if (
      symbol !== normalizedChartSymbol
      || !side
      || openPrice === null
      || closePrice === null
      || openTime === null
      || closeTime === null
      || closeTime < openTime
    ) {
      return;
    }

    // The trade's ticket and its keys.
    const positionTicket = toPositiveIdentifier(record.ticket);
    const signature = fallbackTradeSignature(side, openTime, openPrice, closeTime, closePrice);
    const openingLocationSignature = fallbackOpeningLocationSignature(
      side,
      openTime,
      openPrice,
    );

    // Skip the row when the deals already covered this trade: its ticket is fully closed in the
    // deals, the same exit was matched, a ticket-less entry at the same place is fully closed, or
    // the same whole trade was matched.
    if (
      (positionTicket && (
        fullyClosedPositionTickets.has(positionTicket)
        || pairedPositionCloseSignatures.has(positionCloseSignature(
          positionTicket,
          side,
          closeTime,
          closePrice,
        ))
      ))
      || fullyClosedNoTicketOpeningLocations.has(openingLocationSignature)
      || pairedFallbackSignatures.has(signature)
    ) {
      return;
    }

    // Make unique keys for this row's entry and exit.
    const volume = toFinitePositiveNumber(record.volume) ?? 0;
    const openingIdentity = [
      'closed-open',
      positionTicket ?? 'no-position',
      symbol,
      side,
      openTime,
      numberIdentity(openPrice),
    ].join('-');

    const closingIdentity = [
      'closed-close',
      positionTicket ?? 'no-position',
      symbol,
      closeTime,
      numberIdentity(closePrice),
      numberIdentity(volume),
    ].join('-');

    const rowIdentity = `${openingIdentity}|${closingIdentity}`;

    // The same row came twice: use it once.
    if (fallbackRows.has(rowIdentity)) return;
    fallbackRows.add(rowIdentity);

    // Find the candles of the entry and exit, and build the two executions for the arrows.
    const alignedOpenTime = alignExecutionToLoadedCandle(openTime, timeline);
    const alignedCloseTime = alignExecutionToLoadedCandle(closeTime, timeline);

    // The entry as an execution, on the trade's own side.
    const openingExecution: NormalizedDealExecution = {
      identity: openingIdentity,
      sourceTicket: null,
      positionTicket,
      symbol,
      action: side,
      entry: 'in',
      volume,
      price: openPrice,
      time: openTime,
    };

    // The exit is the opposite side (a buy trade is closed by a sell).
    const closingExecution: NormalizedDealExecution = {
      identity: closingIdentity,
      sourceTicket: null,
      positionTicket,
      symbol,
      action: oppositeAction(side),
      entry: 'out',
      volume,
      price: closePrice,
      time: closeTime,
    };

    // Is the entry arrow already drawn? With a ticket: only an entry of the same trade (or a
    // ticket-less entry at the same place) counts, because two trades can open at the same second
    // and price. Without a ticket: any entry at the same side, time and price counts.
    // A ticketed fallback must only reuse the opening arrow for that exact
    // position. Two independent trades can legitimately open at the same
    // second and price. Location-only reuse is reserved for rows whose broker
    // omitted the position ticket, where no stronger identity exists.
    const openingAlreadyRepresented = positionTicket
      ? (
        pairedOpeningSignatures.has(fallbackOpeningSignature(
          positionTicket,
          side,
          openTime,
          openPrice,
        ))
        || pairedNoTicketOpeningLocationSignatures.has(openingLocationSignature)
      )
      : pairedOpeningLocationSignatures.has(openingLocationSignature);

    // Draw the entry arrow when it is on a loaded candle and not drawn yet.
    if (alignedOpenTime !== null && !openingAlreadyRepresented) {
      const marker = buildExecutionMarker(
        openingExecution,
        'open',
        alignedOpenTime,
        buyColor,
        sellColor,
      );

      // Add the arrow once.
      if (!markerIds.has(marker.id)) {
        markerIds.add(marker.id);
        result.markers.push(marker);
      }
    }

    // Draw the exit arrow when it is on a loaded candle.
    if (alignedCloseTime !== null) {
      const marker = buildExecutionMarker(
        closingExecution,
        'close',
        alignedCloseTime,
        buyColor,
        sellColor,
      );

      // Add the arrow once.
      if (!markerIds.has(marker.id)) {
        markerIds.add(marker.id);
        result.markers.push(marker);
      }
    }

    // A line needs both ends on loaded candles.
    if (alignedOpenTime === null || alignedCloseTime === null) return;

    // Add the joining line once per unique ticket pair and unique (color, entry, exit) geometry.
    const segmentId = `trade-history-segment-${openingIdentity}-${closingIdentity}`;
    const segmentColor = side === 'buy' ? buyColor : sellColor;
    const geometryKey = segmentGeometrySignature(
      segmentColor,
      alignedOpenTime,
      openPrice,
      alignedCloseTime,
      closePrice,
    );
    if (segmentIds.has(segmentId) || segmentGeometryKeys.has(geometryKey)) return;
    segmentIds.add(segmentId);
    segmentGeometryKeys.add(geometryKey);
    result.tradeHistorySegments.push({
      id: segmentId,
      fromTime: alignedOpenTime,
      fromPrice: openPrice,
      toTime: alignedCloseTime,
      toPrice: closePrice,
      color: segmentColor,
      lineWidth: TRADE_HISTORY_CONNECTOR_LINE_WIDTH,
    });
  });

  // Return everything in a fixed order.
  return sortOverlayResult(result);
};
