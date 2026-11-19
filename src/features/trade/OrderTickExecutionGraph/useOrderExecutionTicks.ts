// =============================================================================
// FILE: src/features/trade/OrderTickExecutionGraph/useOrderExecutionTicks.ts
//
// WHAT THIS FILE DOES (in simple words):
// React hook that collects live Bid/Ask quotes for the active symbol into a
// rolling in-memory buffer of `TickPoint` entries for the tick execution graph.
//
// HOW IT WORKS:
// - Resets the tick buffer immediately whenever the selected symbol changes.
// - Deduplicates identical consecutive quotes using a `time:bid:ask` key so
//   unrelated component re-renders do not add duplicate flat points.
// =============================================================================

/**
 * Live tick aggregation hook.
 *
 * Subscribes to bid/ask updates for a symbol and maintains a rolling buffer
 * of `TickPoint` history. Every rendered point comes from an observed broker
 * quote; an idle or unavailable feed leaves the trace unchanged.
 */
import { useRef } from 'react';
import {
  appendTick,
  createInitialTickHistory,
  isFiniteTickValue,
} from './tickHelpers';
import { DEFAULT_MAX_TICKS, type LiveOrderTickExecutionGraphProps, type TickPoint } from './types';

// Maintains and returns the rolling array of real broker ticks observed for `symbol`.
export function useOrderExecutionTicks({
  symbol,
  bid,
  ask,
  timestamp,
  enabled = true,
  maxTicks = DEFAULT_MAX_TICKS,
  priceDecimals = 5,
}: LiveOrderTickExecutionGraphProps) {
  // Store tick history in refs so appending a quote during render avoids extra cascading renders.
  const lastRealTickKeyRef = useRef('');
  const previousSymbolRef = useRef(symbol);
  const ticksRef = useRef<TickPoint[]>([]);

  // Clear previous symbol's trace immediately when the user switches instruments.
  if (previousSymbolRef.current !== symbol) {
    previousSymbolRef.current = symbol;
    ticksRef.current = [];
    lastRealTickKeyRef.current = '';
  }

  // Validate the incoming quote and append it only if it differs from the previous recorded tick.
  if (enabled && isFiniteTickValue(bid) && isFiniteTickValue(ask) && bid > 0 && ask > 0 && ask >= bid) {
    const tickTime = isFiniteTickValue(timestamp) && timestamp > 0 ? timestamp : Date.now();
    const nextTick: TickPoint = {
      time: tickTime,
      bid,
      ask,
    };

    const tickKey = `${nextTick.time}:${nextTick.bid}:${nextTick.ask}`;
    if (tickKey !== lastRealTickKeyRef.current) {
      lastRealTickKeyRef.current = tickKey;
      ticksRef.current = ticksRef.current.length === 0
        ? createInitialTickHistory(nextTick, priceDecimals, maxTicks)
        : appendTick(ticksRef.current, nextTick, maxTicks);
    }
  }

  return ticksRef.current;
}
