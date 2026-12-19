// =============================================================================
// FILE: useExecutableQuote.ts
//
// What this file does:
// A shared "can I trade at this price right now?" check for one symbol. Every button that sends an
// order or changes a position at the market price uses it: Close Position, Close By, Modify
// Position (SL/TP = stop loss / take profit), Pending Order, and the chart's Buy/Sell buttons.
//
// It "fails closed": when in doubt (no price, old price, a REST snapshot instead of a live tick,
// the feed is unhealthy, nobody logged in), trading is NOT allowed and the buttons are disabled.
//
// Main pieces:
// - toExecutableQuoteInput: turns a live snapshot into the shape the trade check expects.
// - useExecutableQuote: a hook that starts the live price feed for the symbol, returns the latest
//   price and whether it may be used, and re-checks every second and whenever the feed health
//   changes.
//
// Trading words: bid = sell price, ask = buy price, tick = one price update.
//
// Uses: the live price store (useLiveQuotes.ts), the feed health runtime, and the trade check
// rules in market/quoteIntegrity.
// =============================================================================

// Imports: React hooks, the feed health store, the trade check, and the live price hooks.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import {
  getFeedHealthRenderSnapshot,
  subscribeFeedHealth,
} from '../../market/feedHealthRuntime';
import {
  resolveSessionQuoteActionAvailability,
  type ExecutableQuoteInput,
  type QuoteActionAvailability,
} from '../../market/quoteIntegrity';
import {
  getCurrentLiveQuoteSnapshot,
  useLiveQuoteSnapshot,
  useLiveQuoteSubscription,
} from './useLiveQuotes';
import { isAndroidKeyboardGlidePaused } from '../../ui/components/androidKeyboardGlideState';
import { useAppForeground } from '../../hooks/useAppForeground';
import type { LiveQuoteSnapshot } from './liveQuoteSnapshot';

// Turns a value into a positive price number, or undefined when it is not a usable price.
const toPositivePrice = (value: unknown): number | undefined => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

// Turns a live snapshot into the input of the trade check. Returns null when there is no snapshot.
/**
 * Normalize a live snapshot into the shape the execution gate expects.
 * Used by Close Position, SL/TP modify, bulk close, etc. so they all share
 * the same bid/ask + receipt-time treatment as Order Ticket.
 */
export function toExecutableQuoteInput(
  quote: LiveQuoteSnapshot | null | undefined,
): ExecutableQuoteInput | null {
  // No price at all for this symbol yet.
  if (!quote) return null;

  // Read the sell and buy prices as positive numbers.
  const bid = toPositivePrice(quote.bid);
  const ask = toPositivePrice(quote.ask);

  // A price is missing or invalid: pass the snapshot on unchanged, and the trade check will reject
  // it.
  if (bid === undefined || ask === undefined) {
    return {
      ...quote,
      transport: quote.transport,
    };
  }

  // Prices are valid: pass clean numbers, use the tick time when there is no receive time, and
  // keep the server's tick time.
  return {
    ...quote,
    bid,
    ask,
    lastReceivedAt: quote.lastReceivedAt ?? quote.lastTickAt,
    feedTickAt: quote.feedTickAt,

    // A REST snapshot always stays marked as REST, so it can never pass as a live tick. Anything
    // without a mark came through the live subscription, so it counts as websocket.
    // Live subscription path stamps websocket ticks; never promote REST.
    transport: quote.transport === 'rest_snapshot' ? 'rest_snapshot' : quote.transport ?? 'websocket',
  };
}

// Hook used by trade buttons and screens.
// - symbol: the symbol to check (for example EURUSD).
// - active: when false (screen hidden), the feed and the one-second clock are switched off.
// - renderIntervalMs: redraw at most once per this many ms (0 = on every price change).
// Returns:
// - quote: the latest live snapshot (for showing prices).
// - availability: allowed (with bid and ask) or not allowed (with a reason).
// - getCurrentAvailability / getCurrentExecutableQuoteState: functions that check the very newest
//   price at the moment of the tap, not the value from the last redraw.
/**
 * Shared fail-closed quote gate for any control that can change an order or
 * position at a market-dependent price (Close, SL/TP modify, bulk close, …).
 * The health subscription and one-second clock make controls disable as
 * status/freshness changes even without a tick.
 */
export function useExecutableQuote(
  symbol: string,
  active = true,
  renderIntervalMs = 0,
) {
  // Keep the live price feed running for this symbol while active.
  useLiveQuoteSubscription(symbol, active);

  // Read the latest price and redraw when it changes.
  const quote = useLiveQuoteSnapshot(symbol, active, renderIntervalMs);

  // Read the feed health and redraw when it changes. useSyncExternalStore = a React hook that
  // reads a value kept outside React and redraws when it changes. The value itself is not read
  // below; it is only used as a "recalculate now" signal.
  // Render snapshot: stable identity between notifications (uSES contract).
  // Availability below still reads the always-fresh state internally.
  const health = useSyncExternalStore(
    subscribeFeedHealth,
    getFeedHealthRenderSnapshot,
    getFeedHealthRenderSnapshot,
  );

  // The current time, remembered by the hook. useState = a value the hook remembers; changing it
  // redraws the component.
  const [now, setNow] = useState(() => Date.now());
  const appForeground = useAppForeground();
  const isClockActive = active && appForeground;

  // Convert the snapshot only when it changes. useMemo = remembers a calculated value until its
  // inputs change.
  const executableQuote = useMemo(() => toExecutableQuoteInput(quote), [quote]);

  // Run the trade check again when the price, the clock or the feed health changes. The check also
  // makes sure the price belongs to the logged-in session. Always clamp `now` up to `Date.now()`
  // so a fresh tick arriving after the 1s clock was paused (hidden tab, background, or keyboard
  // glide) is never rejected as a future-skewed stale quote.
  const availability = useMemo<QuoteActionAvailability>(
    () => resolveSessionQuoteActionAvailability(executableQuote, Math.max(now, Date.now())),
    [health, now, executableQuote],
  );

  const availabilityReason = availability.allowed ? undefined : availability.reason;
  const executableQuoteRef = useRef(executableQuote);
  executableQuoteRef.current = executableQuote;
  const availabilityAllowedRef = useRef(availability.allowed);
  availabilityAllowedRef.current = availability.allowed;
  const availabilityReasonRef = useRef(availabilityReason);
  availabilityReasonRef.current = availabilityReason;

  // Every second while focused and foregrounded, check whether the quote freshness gate actually
  // flipped before committing a React state update so steady fresh feeds never trigger 1 Hz
  // full-screen re-renders.
  useEffect(() => {
    // Hidden screen or backgrounded app: no 1s clock.
    if (!isClockActive) return;
    const syncFreshnessGate = () => {
      const nextNow = Date.now();
      const nextAvailability = resolveSessionQuoteActionAvailability(
        executableQuoteRef.current,
        nextNow,
      );
      const nextReason = nextAvailability.allowed ? undefined : nextAvailability.reason;
      if (
        nextAvailability.allowed !== availabilityAllowedRef.current ||
        nextReason !== availabilityReasonRef.current
      ) {
        setNow(nextNow);
      }
    };
    syncFreshnessGate();
    const timer = setInterval(() => {
      if (isAndroidKeyboardGlidePaused()) return;
      syncFreshnessGate();
    }, 1_000);
    return () => clearInterval(timer);
  }, [isClockActive]);

  // Function for the moment of the tap: reads the newest price straight from the store (or the
  // shown price when the hook is inactive) and runs the trade check with the exact current time.
  // useCallback = keeps the same function between redraws unless its inputs change.
  const getCurrentExecutableQuoteState = useCallback(
    () => {
      // Active: read the newest price from the store right now. Inactive: use the price from the
      // last redraw.
      const latestQuote = active
        ? getCurrentLiveQuoteSnapshot(symbol)
        : quote;

      // Return that price together with the trade check result for it.
      return {
        quote: latestQuote,
        availability: resolveSessionQuoteActionAvailability(
          toExecutableQuoteInput(latestQuote),
          Date.now(),
        ),
      } as const;
    },
    [active, quote, symbol],
  );

  // Shortcut that returns only the result of the check above.
  const getCurrentAvailability = useCallback(
    () => getCurrentExecutableQuoteState().availability,
    [getCurrentExecutableQuoteState],
  );

  // Give the caller the price, the check result and the two "check now" functions.
  return {
    quote,
    availability,
    getCurrentAvailability,
    getCurrentExecutableQuoteState,
  } as const;
}
