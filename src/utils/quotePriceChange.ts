/**
 * ============================================================================
 * FILE: src/utils/quotePriceChange.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file provides `hasQuotePriceChange(existing, next)`, which compares two
 * live quote snapshots and returns `true` only if a meaningful price movement
 * occurred:
 *   - First valid quote snapshot (`existing === undefined` with a finite bid or ask).
 *   - `bid` changed.
 *   - `ask` changed.
 *   - `bidHigh` or `bidLow` differs from `existingBid` (meaning price spiked up
 *     or down and returned within a single coalesced frame, which still needs
 *     to extend the live chart candle wick).
 *
 * UI NOTE:
 * Indirectly prevents redundant React state updates and UI re-renders on
 * duplicate WebSocket quote ticks while preserving intra-frame chart wicks.
 * ============================================================================
 */

// Shape of a quote snapshot containing optional bid, ask, and intra-frame high/low fields.
type QuotePriceSnapshot = {
  bid?: unknown;
  ask?: unknown;
  bidHigh?: unknown;
  bidLow?: unknown;
};

// Parses a number or non-empty numeric string into a finite number, or returns `undefined`.
const toFiniteNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
};

// Returns `true` if `next` represents a new price or intra-frame wick excursion compared to `existing`.
export const hasQuotePriceChange = (
  existing: QuotePriceSnapshot | undefined,
  next: QuotePriceSnapshot,
): boolean => {
  // Parse the incoming bid and ask prices.
  const nextBid = toFiniteNumber(next.bid);
  const nextAsk = toFiniteNumber(next.ask);

  // If there was no previous quote, treat any finite bid or ask as a change.
  if (!existing) {
    return nextBid !== undefined || nextAsk !== undefined;
  }

  // Parse the previous quote's bid and ask prices.
  const existingBid = toFiniteNumber(existing.bid);
  const existingAsk = toFiniteNumber(existing.ask);

  // Detect a change in the bid price.
  if (nextBid !== undefined && nextBid !== existingBid) {
    return true;
  }

  // Detect a change in the ask price.
  if (nextAsk !== undefined && nextAsk !== existingAsk) {
    return true;
  }

  // Parse optional intra-frame coalesced bid high and low excursions.
  const nextBidHigh = toFiniteNumber(next.bidHigh);
  const nextBidLow = toFiniteNumber(next.bidLow);

  // Detect an upward intra-frame bid excursion even if `nextBid` settled back to `existingBid`.
  if (existingBid !== undefined && nextBidHigh !== undefined && nextBidHigh !== existingBid) {
    return true;
  }

  // Detect a downward intra-frame bid excursion even if `nextBid` settled back to `existingBid`.
  if (existingBid !== undefined && nextBidLow !== undefined && nextBidLow !== existingBid) {
    return true;
  }

  // Nothing price-related changed.
  return false;
};
