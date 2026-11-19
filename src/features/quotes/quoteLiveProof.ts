// =============================================================================
// FILE: quoteLiveProof.ts
//
// What this file does:
// Decides when the Quotes screen header may claim that prices are "LIVE" (the Speed / LIVE
// indicator). The app must see real proof first: good live ticks (price updates) from the server,
// for the symbols the user asked for, that carry the server's own time.
//
// Two levels of proof:
// - "Sustained" (used for logged-in users, where trading depends on it): at least 3 good ticks
//   spread over at least 3 seconds, with no long gap between them.
// - "Accepted" (used for guests browsing the public demo market, where prices are display-only):
//   one fresh good tick is enough.
//
// The proof is a small frozen (read-only) state object. Each tick produces a new state object;
// nothing is changed in place.
//
// Trading words: bid = sell price, ask = buy price, tick = one price update.
//
// Used by: the Quotes screen.
// =============================================================================

// The tick type and the symbol name cleaner.
import type { QuoteTickEvent } from '../../api/ws/quoteTickNormalizer';
import { normalizeQuoteSymbolKey } from '../../domain/symbols';

// Sustained proof needs at least 3 good ticks...
export const QUOTE_LIVE_PROOF_MIN_TICKS = 3;

// ...spread over at least 3 seconds.
export const QUOTE_LIVE_PROOF_MIN_SPAN_MS = 3_000;

// A server time may be up to 5 seconds "in the future" compared with the phone clock (clocks are
// never exactly equal). More than that is treated as a wrong time.
const QUOTE_LIVE_PROOF_MAX_FUTURE_SKEW_MS = 5_000;

/**
 * The proof collected so far:
 * - qualifyingTickCount: good ticks counted (stops counting at 3).
 * - firstQualifyingTickAt / lastQualifyingTickAt: when the first and the latest good tick arrived
 *   (0 = none).
 * - sustained: true once the sustained proof has been reached.
 */
export type QuoteLiveProofState = Readonly<{
  qualifyingTickCount: number;
  firstQualifyingTickAt: number;
  lastQualifyingTickAt: number;
  sustained: boolean;
}>;

/**
 * The result of checking one tick: was the tick accepted as good, and the new proof state.
 */
export type QuoteLiveProofAdvanceResult = Readonly<{
  accepted: boolean;
  state: QuoteLiveProofState;
}>;

/**
 * An empty proof: no good ticks yet. Object.freeze makes the object read-only.
 */
export const createQuoteLiveProofState = (): QuoteLiveProofState => Object.freeze({
  qualifyingTickCount: 0,
  firstQualifyingTickAt: 0,
  lastQualifyingTickAt: 0,
  sustained: false,
});

// True for a normal number above zero.
const isFinitePositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

// True when the tick is for one of the symbols the screen asked for. Both the broker's exact name
// and the general name are checked, after cleaning.
const isRequestedSymbol = (
  tick: QuoteTickEvent,
  requestedSymbols: ReadonlySet<string>,
): boolean => {
  const candidates = [tick.rawSymbol, tick.symbol]
    .map((symbol) => normalizeQuoteSymbolKey(String(symbol ?? '')))
    .filter(Boolean);

  return candidates.some((symbol) => requestedSymbols.has(symbol));
};

// True when the server's tick time is recent: not older than the stale limit when it reached the
// phone, and not more than 5 seconds in the future.
const hasFreshServerTimestamp = (
  feedTickAt: number,
  receivedAt: number,
  staleAfterMs: number,
): boolean => {
  // How old the tick was when the phone received it.
  const ageMs = receivedAt - feedTickAt;

  return (
    Number.isFinite(staleAfterMs) &&
    staleAfterMs > 0 &&
    ageMs >= -QUOTE_LIVE_PROOF_MAX_FUTURE_SKEW_MS &&
    ageMs <= staleAfterMs
  );
};

// Checks one tick and returns the updated proof. A tick that fails any check is "not accepted" and
// the proof stays as it was.
/**
 * Tracks the narrow proof used by the Quotes Speed/LIVE indicator.
 *
 * The transport has already fenced the callback by broker/account/credential
 * owner. This final UI gate additionally requires a requested symbol, a valid
 * bid/ask pair, and a real server timestamp (`feedTickAt`). Client receive-time
 * fallback ticks can still support the existing quote/candle compatibility
 * paths, but they cannot claim a live feed in the Quotes header.
 */
export const advanceQuoteLiveProof = (
  previous: QuoteLiveProofState,
  tick: QuoteTickEvent,
  requestedSymbols: ReadonlySet<string>,
  staleAfterMs: number,
): QuoteLiveProofAdvanceResult => {
  // Reject the tick when any of these is true: it did not come over the live websocket (for
  // example a REST snapshot); it is for a symbol the screen did not ask for; the bid or ask is
  // missing or not positive; the ask is below the bid; the server time or the receive time is
  // missing; the server time is too old or too far in the future; or the server itself marked the
  // tick stale or degraded.
  if (
    // Not from the live websocket, or not a symbol the screen asked for.
    tick.transport !== 'websocket' ||
    !isRequestedSymbol(tick, requestedSymbols) ||
    // Missing or impossible prices (the buy price may never be below the sell price).
    !isFinitePositive(tick.bid) ||
    !isFinitePositive(tick.ask) ||
    tick.ask < tick.bid ||
    // Missing server time or receive time, or a server time that is too old or too far ahead.
    !isFinitePositive(tick.feedTickAt) ||
    !isFinitePositive(tick.receivedAt) ||
    !hasFreshServerTimestamp(tick.feedTickAt, tick.receivedAt, staleAfterMs) ||
    // The server itself says the price is old or of lower quality.
    tick.stale === true ||
    tick.degraded === true
  ) {
    return Object.freeze({ accepted: false, state: previous });
  }

  // Start counting again when there was a long gap since the last good tick (longer than the stale
  // limit), or when the receive time went backwards (the phone clock jumped).
  const resetForGap =
    previous.lastQualifyingTickAt > 0 &&
    (
      tick.receivedAt < previous.lastQualifyingTickAt ||
      tick.receivedAt - previous.lastQualifyingTickAt > staleAfterMs
    );

  // The proof to build on: an empty one after a gap, otherwise the previous one.
  const base = resetForGap ? createQuoteLiveProofState() : previous;

  // The time of the first good tick in this run (this tick, if it is the first).
  const firstQualifyingTickAt =
    base.firstQualifyingTickAt > 0
      ? base.firstQualifyingTickAt
      : tick.receivedAt;

  // Count this tick, but never above 3 (more is not needed).
  const qualifyingTickCount = Math.min(
    QUOTE_LIVE_PROOF_MIN_TICKS,
    base.qualifyingTickCount + 1,
  );

  // Sustained stays true once reached (until a gap resets it). Otherwise it becomes true when
  // there are 3 good ticks and at least 3 seconds between the first and this one.
  const sustained =
    base.sustained ||
    (
      qualifyingTickCount >= QUOTE_LIVE_PROOF_MIN_TICKS &&
      tick.receivedAt - firstQualifyingTickAt >= QUOTE_LIVE_PROOF_MIN_SPAN_MS
    );

  // Return "accepted" with the new read-only proof state. The latest good tick time is this tick's
  // receive time.
  return Object.freeze({
    accepted: true,
    state: Object.freeze({
      qualifyingTickCount,
      firstQualifyingTickAt,
      lastQualifyingTickAt: tick.receivedAt,
      sustained,
    }),
  });
};

/**
 * True when the sustained proof was reached AND the latest good tick is still recent (not older
 * than the stale limit, and not in the future). Used for logged-in users.
 */
export const hasFreshSustainedQuoteLiveProof = (
  state: QuoteLiveProofState,
  now: number,
  staleAfterMs: number,
): boolean =>
  state.sustained &&
  Number.isFinite(now) &&
  now >= state.lastQualifyingTickAt &&
  now - state.lastQualifyingTickAt <= staleAfterMs;

// True when at least one good tick was accepted and the latest one is still recent. Used for
// guests on the public demo market.
/**
 * Public demo quotes are display-only and already passed the strict frame
 * validator above. One fresh accepted WebSocket tick is sufficient to show
 * anonymous users that prices are live; authenticated execution health keeps
 * the stronger sustained three-second proof.
 */
export const hasFreshAcceptedQuoteLiveProof = (
  state: QuoteLiveProofState,
  now: number,
  staleAfterMs: number,
): boolean =>
  state.qualifyingTickCount > 0 &&
  Number.isFinite(now) &&
  now >= state.lastQualifyingTickAt &&
  now - state.lastQualifyingTickAt <= staleAfterMs;
