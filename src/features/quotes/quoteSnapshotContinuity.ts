// =============================================================================
// FILE: quoteSnapshotContinuity.ts
//
// What this file does:
// Keeps the last real price of each symbol in memory while the user's login token is renewed in
// the background ("token rotation"), so the Quotes rows do not go blank for a moment. Prices kept
// across a token renewal are shown, but marked stale and not tradable, so no order can be placed
// with them until a fresh live tick arrives.
//
// Safety rule: the prices belong to one "session" (one broker + account + login). If the session
// changes (logout, other account, other broker), everything kept here is thrown away, so one
// account's prices can never be shown for another.
//
// Trading words: bid = sell price, ask = buy price.
//
// Used by: useLiveQuotes.ts (the live price store).
// =============================================================================

import type { LiveQuoteSnapshot } from './liveQuoteSnapshot';
import {
  registerMemoryPressureListener,
  type MemoryPressureReason,
} from '../../utils/memoryPressure';

const MAX_RETAINED_QUOTE_SNAPSHOTS = 200;
const BACKGROUND_RETAINED_QUOTE_SNAPSHOTS = 64;

type ContinuityRef = { deref: () => QuoteSnapshotContinuity | undefined };
const activeContinuityInstances = new Set<ContinuityRef>();

function trackContinuityInstance(instance: QuoteSnapshotContinuity): void {
  if (typeof WeakRef === 'function') {
    activeContinuityInstances.add(new WeakRef(instance));
  } else {
    activeContinuityInstances.add({ deref: () => instance });
  }
}

registerMemoryPressureListener((reason) => {
  for (const ref of Array.from(activeContinuityInstances)) {
    const instance = ref.deref();
    if (!instance) {
      activeContinuityInstances.delete(ref);
      continue;
    }
    instance.trimForMemoryPressure(reason);
  }
});

/**
 * Who the prices belong to:
 * - sessionKey: the broker + account + login. It stays the same when only the token is renewed.
 * - credentialKey: the same plus the current login token. It changes on every token renewal.
 */
export type QuoteSnapshotDisplayScope = Readonly<{
  sessionKey: string;
  credentialKey: string;
}>;

// Returns a copy of the quote marked as stale, not tradable and degraded (lower quality). The
// prices stay visible, but the trade checks will refuse them. Returns undefined when there is no
// quote.
/** Preserve the last real prices without renewing their execution eligibility. */
export const markQuoteSnapshotUnavailable = (
  quote: LiveQuoteSnapshot | undefined,
): LiveQuoteSnapshot | undefined => quote && ({
  ...quote,
  stale: true,
  tradable: false,
  degraded: true,
});

// Small in-memory store: one kept quote per symbol, for the current session only.
/**
 * Memory-only continuity for an in-place token rotation. Account, broker, and
 * activation changes use another session key and can never reuse these prices.
 */
export class QuoteSnapshotContinuity {
  // The session the kept prices belong to (empty = none yet).
  private sessionKey = '';

  // Kept quotes by symbol, each with the credential key (token) that was active when it was saved.
  private snapshots = new Map<string, {
    credentialKey: string;
    quote: LiveQuoteSnapshot;
  }>();

  constructor() {
    trackContinuityInstance(this);
  }

  // Makes sure the store belongs to the given session. If the session is different, empty the
  // store and switch to the new one. Returns false when the scope is incomplete (no session or no
  // token), which means "do not read or save anything".
  private selectSession(scope: QuoteSnapshotDisplayScope): boolean {
    if (this.sessionKey !== scope.sessionKey) {
      this.clear();
      this.sessionKey = scope.sessionKey;
    }

    return Boolean(scope.sessionKey && scope.credentialKey);
  }

  // Saves the last price of a symbol. Only saves real prices: the bid must be a positive number
  // and the ask must be a number not lower than the bid. Anything else is ignored.
  retain(scope: QuoteSnapshotDisplayScope, symbol: string, quote: LiveQuoteSnapshot | undefined): void {
    if (!this.selectSession(scope) || !quote ||
      typeof quote.bid !== 'number' || !Number.isFinite(quote.bid) || quote.bid <= 0 ||
      typeof quote.ask !== 'number' || !Number.isFinite(quote.ask) || quote.ask < quote.bid) {
      return;
    }

    // Remember the quote together with the token it was received with, bounded to 200 entries (FIFO/LRU).
    if (this.snapshots.has(symbol)) {
      this.snapshots.delete(symbol);
    }
    this.snapshots.set(symbol, { credentialKey: scope.credentialKey, quote });
    while (this.snapshots.size > MAX_RETAINED_QUOTE_SNAPSHOTS) {
      const oldestKey = this.snapshots.keys().next().value;
      if (oldestKey === undefined) break;
      this.snapshots.delete(oldestKey);
    }
  }

  // Gives back the kept price of a symbol for the given scope, or undefined.
  read(scope: QuoteSnapshotDisplayScope, symbol: string): LiveQuoteSnapshot | undefined {
    // Incomplete scope, or a new session (the store was just emptied): nothing to give.
    if (!this.selectSession(scope)) return undefined;
    const retained = this.snapshots.get(symbol);

    // No price kept for this symbol.
    if (!retained) return undefined;

    // Same token as when saved: return the quote as it is. Saved under an older token: return it
    // marked unavailable (visible, but not tradable).
    return retained.credentialKey === scope.credentialKey
      ? retained.quote
      : markQuoteSnapshotUnavailable(retained.quote);
  }

  // Trims or clears cached snapshots on OS memory pressure / backgrounding.
  trimForMemoryPressure(reason: MemoryPressureReason): void {
    if (reason === 'memoryWarning' || reason === 'manual') {
      this.snapshots.clear();
      return;
    }
    if (reason === 'background') {
      while (this.snapshots.size > BACKGROUND_RETAINED_QUOTE_SNAPSHOTS) {
        const oldestKey = this.snapshots.keys().next().value;
        if (oldestKey === undefined) break;
        this.snapshots.delete(oldestKey);
      }
    }
  }

  // Forgets the session and every kept price.
  clear(): void {
    this.sessionKey = '';
    this.snapshots.clear();
  }
}
