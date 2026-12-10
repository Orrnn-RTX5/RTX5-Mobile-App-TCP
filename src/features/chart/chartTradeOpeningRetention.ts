// =============================================================================
// FILE: chartTradeOpeningRetention.ts
//
// Keeps the "trade opened here" marks on the chart after a trade is closed. The chart draws an
// arrow where each trade (position) was opened. When the user closes a trade, it leaves the open
// positions list right away, but the trade history from the server may arrive a little later.
// Without this file, the arrow would disappear for a moment and then come back. So we remember
// every opening we have seen and keep showing it. The memory is reset when the broker or account
// changes, and is limited to a maximum size so it does not grow forever in a long session. Main
// pieces: the state type, a function to make a new state, a key builder, a copy helper, and
// retainChartTradeOpenings (the main function).
// =============================================================================

// Imports: the open position type used by the chart overlays, and a helper that cleans symbol
// names.
import type { ChartTradeHistoryOpenPosition } from './chartOverlays/tradeHistory';
import { normalizeChartOverlaySymbol } from './chartOverlays/symbolUtils';

/**
 * What we remember:
 * - scopeKey: which broker / account session the memory belongs to.
 * - openings: every opening seen, keyed by ticket (or by place and time when there is no ticket).
 */
export type ChartTradeOpeningRetentionState = {
  scopeKey: string;
  openings: Map<string, ChartTradeHistoryOpenPosition>;
};

/**
 * Makes an empty memory.
 */
export const createChartTradeOpeningRetentionState = (): ChartTradeOpeningRetentionState => ({
  scopeKey: '',
  openings: new Map(),
});

// Builds a unique name for one opening, so the same trade is stored only once.
const buildOpeningKey = (position: ChartTradeHistoryOpenPosition): string => {
  // Best case: the trade has a ticket number (its ID on the server).
  const ticket = String(position.id ?? position.ticket ?? '').trim();
  if (ticket) return `ticket:${ticket}`;

  // No ticket: use symbol, side, open time and open price together as the name.
  return [
    'location',
    normalizeChartOverlaySymbol(position.symbol),
    position.side,
    String(position.openTime ?? position.time_create ?? ''),
    String(position.openPrice ?? position.price_open ?? ''),
  ].join(':');
};

// Copies only the fields the chart needs, so we do not keep the whole live object.
const copyOpening = (
  position: ChartTradeHistoryOpenPosition,
): ChartTradeHistoryOpenPosition => ({
  id: position.id,
  ticket: position.ticket,
  symbol: position.symbol,
  side: position.side,
  openPrice: position.openPrice,
  price_open: position.price_open,
  openTime: position.openTime,
  time_create: position.time_create,
  volume: position.volume,
});

// Adds the current open positions to the memory and returns every opening remembered, including
// ones whose trades are already closed.
/**
 * Remembers each broker-confirmed opening after its live position disappears.
 * Closing and history endpoints can settle in different polls; retaining the
 * opening prevents its arrow from blinking away during that handoff. The map
 * is isolated per broker/account session and bounded for long app sessions.
 */
export const retainChartTradeOpenings = (
  state: ChartTradeOpeningRetentionState,
  scopeKey: string,
  currentPositions: readonly ChartTradeHistoryOpenPosition[],
  maxEntries = 250,
): ChartTradeHistoryOpenPosition[] => {
  // No account session (for example logged out): forget everything and show no marks.
  if (!scopeKey) {
    state.scopeKey = '';
    state.openings.clear();
    return [];
  }

  // The user switched account or broker: start a fresh memory for the new session.
  if (state.scopeKey !== scopeKey) {
    state.scopeKey = scopeKey;
    state.openings.clear();
  }

  // Save or refresh each open position.
  currentPositions.forEach((position) => {
    const key = buildOpeningKey(position);

    // Refresh insertion order so the bounded map evicts the oldest observed
    // trade rather than a currently-active one.
    state.openings.delete(key);
    state.openings.set(key, copyOpening(position));
  });

  // Keep the memory under the limit by removing the oldest entries first. A Map keeps the order in
  // which keys were added, so the first key is the oldest.
  const limit = Math.max(1, Math.floor(maxEntries));
  while (state.openings.size > limit) {
    const oldestKey = state.openings.keys().next().value;

    // Safety stop if the map is somehow empty.
    if (typeof oldestKey !== 'string') break;
    state.openings.delete(oldestKey);
  }

  // Return all remembered openings as a list.
  return [...state.openings.values()];
};

// Drops remembered openings that are no longer open, keeping every active
// opening plus only the newest few closed ones. Used when memory is tight or
// the chart is hidden, so closed-trade arrows do not pin memory for long.
export const pruneChartTradeOpenings = (
  state: ChartTradeOpeningRetentionState,
  activePositions: readonly ChartTradeHistoryOpenPosition[],
  maxClosedEntries = 40,
): void => {
  const activeKeys = new Set<string>();
  activePositions.forEach((position) => {
    activeKeys.add(buildOpeningKey(position));
  });

  // Closed keys in map order, oldest first.
  const closedKeys: string[] = [];
  for (const key of state.openings.keys()) {
    if (!activeKeys.has(key)) closedKeys.push(key);
  }

  const limit = Math.max(0, Math.floor(maxClosedEntries));
  const excess = closedKeys.length - limit;
  for (let index = 0; index < excess; index += 1) {
    state.openings.delete(closedKeys[index]);
  }
};
