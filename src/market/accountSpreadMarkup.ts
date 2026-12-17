// ============================================================================
// FILE: src/market/accountSpreadMarkup.ts
// PURPOSE: Session-scoped store holding the authenticated account's per-symbol
//          spread shaping map loaded from `GET /api/v2/instruments`.
//          Automatically clears on logout, account switch, or broker switch
//          while surviving in-place token rotation (`credentials_updated`), so
//          guest mode and other accounts never inherit another group's markup.
// ============================================================================

import {
  captureActiveBrokerSessionProvenance,
  subscribeActiveBrokerSession,
} from '../state/activeBrokerSession';
import {
  EMPTY_SPREAD_MARKUP_MAP,
  applySpreadMarkupFromMap,
  areSpreadMarkupMapsEqual,
  normalizeSpreadMarkupSymbol,
  type SpreadMarkupEntry,
  type SpreadMarkupMap,
  type SpreadMarkupQuoteTag,
} from './spreadMarkup';

type Listener = () => void;

let activeOwnerNamespace: string | null = null;
let activeMap: SpreadMarkupMap = EMPTY_SPREAD_MARKUP_MAP;
const listeners = new Set<Listener>();

const notify = (): void => {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Never allow one subscriber failure to block other quote consumers.
    }
  });
};

const commit = (ownerNamespace: string | null, map: SpreadMarkupMap): void => {
  const next = map.size > 0 ? map : EMPTY_SPREAD_MARKUP_MAP;
  activeOwnerNamespace = map.size > 0 ? ownerNamespace : null;
  if (areSpreadMarkupMapsEqual(activeMap, next)) {
    return;
  }
  activeMap = next;
  notify();
};

export const isAccountSpreadMarkupOwner = (cacheNamespace: string): boolean => {
  const trimmed = cacheNamespace.trim();
  if (!trimmed) return false;
  const active = captureActiveBrokerSessionProvenance();
  return Boolean(active && active.cacheNamespace === trimmed);
};

/**
 * Publishes the per-symbol spread shaping map for the active authenticated
 * session identified by `cacheNamespace`. Stale or guest scopes are ignored.
 */
export const setAccountSpreadMarkups = (
  cacheNamespace: string,
  map: SpreadMarkupMap,
): void => {
  if (!isAccountSpreadMarkupOwner(cacheNamespace)) {
    return;
  }
  commit(cacheNamespace.trim(), map);
};

export const clearAccountSpreadMarkups = (): void => {
  commit(null, EMPTY_SPREAD_MARKUP_MAP);
};

export const getAccountSpreadMarkupMap = (): SpreadMarkupMap => activeMap;

export const getAccountSpreadMarkup = (symbol: unknown): SpreadMarkupEntry | undefined =>
  activeMap.size > 0 ? activeMap.get(normalizeSpreadMarkupSymbol(symbol)) : undefined;

/**
 * Widens an authenticated quote once from its raw sides (`rawBid`/`rawAsk`).
 * When no active shaping exists (e.g. Guest Mode or zero-markup groups), a raw
 * quote passes through untouched with zero allocations, and a previously
 * widened quote is restored cleanly to its raw sides.
 */
export const applyAccountSpreadMarkup = <
  T extends { bid?: unknown; ask?: unknown } & SpreadMarkupQuoteTag,
>(
  symbol: unknown,
  quote: T,
): T & SpreadMarkupQuoteTag => {
  if (
    activeMap.size === 0
    && (!quote || (quote.rawBid === undefined && quote.rawAsk === undefined && quote.spreadMarkup === undefined))
  ) {
    return quote;
  }
  return applySpreadMarkupFromMap(symbol, quote, activeMap);
};

export const onAccountSpreadMarkupChange = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** @internal Test-only helper to directly set or reset active spread markups. */
export const __setAccountSpreadMarkupsForTests = (
  ownerNamespace: string | null,
  map: SpreadMarkupMap,
): void => {
  commit(ownerNamespace, map);
};

export const resetAccountSpreadMarkupForTests = (): void => {
  activeOwnerNamespace = null;
  activeMap = EMPTY_SPREAD_MARKUP_MAP;
};

subscribeActiveBrokerSession((event) => {
  if (event.type === 'credentials_updated') {
    return;
  }
  if (
    event.type === 'transition'
    || !event.activeSession
    || (activeOwnerNamespace !== null && event.activeSession.cacheNamespace !== activeOwnerNamespace)
  ) {
    clearAccountSpreadMarkups();
  }
});
