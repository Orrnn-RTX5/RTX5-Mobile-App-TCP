// =================================================================================================
// FILE: symbolResolver.ts
//
// WHAT THIS FILE DOES (in simple words)
// The broker has a list of all instruments it supports (the "instrument catalog"), for example
// "XAUUSDm" or "EURUSD.pro". The server only accepts an order when the symbol is written EXACTLY as
// in that list. This file finds the broker's exact spelling of a symbol.
//
// IMPORTANT RULE
// Only another spelling of the SAME instrument may be used (for example "eurusd.pro" ->
// "EURUSD.pro"). A different suffix is a different instrument, so it is never used as a
// replacement.
//
// MEMORY (CACHE)
// The instrument list is kept in memory for 5 minutes, separately for every login session. The list
// of one session is never used for another session.
// =================================================================================================

/**
 * Broker symbol resolver.
 *
 * The trading endpoint (POST /orders) keys live market data on the EXACT
 * symbol the broker's instrument catalog uses — e.g. "XAUUSDm" or "EURUSD.pro".
 * Broker suffixes are instrument identity, so catalog lookup may correct only
 * equivalent spelling/casing. It must never substitute a base or alias symbol.
 */
// commitApiJson reads a server answer only when it still belongs to the given session.
import { commitApiJson } from '../apiClient';

// Downloads the broker's instrument list.
import { fetchInstrumentCatalogResponse } from '../instruments';

// The error used when the login session changed.
import { StaleBrokerSessionError } from '../brokerApi';

// Turns a symbol into one standard key, so two spellings of the same instrument can be compared.
import { normalizeSymbol } from '../../domain/symbols';

// Tells which session is active right now.
import { captureActiveBrokerSession } from '../../state/activeBrokerSession';

// Hides private values (such as tokens) in text before it is written to the log.
import { redactSensitiveString } from '../../utils/securityRedaction';

// One saved instrument list:
type InstrumentCacheEntry = Readonly<{
  // the symbol names...
  symbols: readonly string[];

  // ...and when they were saved (in milliseconds).
  cachedAt: number;
}>;

// All saved lists. Map: session label -> saved list.
const instrumentCaches = new Map<string, InstrumentCacheEntry>();

// Single-flight coalescing map: concurrent cold lookups for the same session share one GET /instruments.
const inFlightInstrumentFetches = new Map<string, Promise<readonly string[]>>();

// A saved list is used for 5 minutes (5 x 60 x 1000 ms). After that it is downloaded again.
const INSTRUMENT_CACHE_TTL_MS = 5 * 60 * 1000;

// Returns the saved list of a session, or null when there is none or it is too old.
function getCurrentCacheEntry(cacheNamespace: string, now = Date.now()) {
  // Who is logged in right now?
  const capture = captureActiveBrokerSession();

  // If nobody is logged in, or another session is active, stop with an error. A list may never be
  // read for a session that is not active.
  if (!capture || capture.session.cacheNamespace !== cacheNamespace) {
    throw new StaleBrokerSessionError();
  }

  // The saved list of this session (may be missing).
  const entry = instrumentCaches.get(cacheNamespace);

  // How old it is. A missing list counts as endlessly old.
  const age = entry ? now - entry.cachedAt : Infinity;

  // Use it only when it is younger than 5 minutes. A negative age (the phone's clock was moved
  // back) also counts as too old.
  return entry && age >= 0 && age < INSTRUMENT_CACHE_TTL_MS ? entry : null;
}

// Returns the instrument names of a session. It uses the saved list when it is fresh; otherwise it
// downloads the list.
async function fetchInstrumentsCached(cacheNamespace: string): Promise<readonly string[]> {
  // The time right now.
  const now = Date.now();

  // Is there a fresh saved list?
  const currentEntry = getCurrentCacheEntry(cacheNamespace, now);

  // Yes: use it, no download is needed.
  if (currentEntry) return currentEntry.symbols;

  const existingInFlight = inFlightInstrumentFetches.get(cacheNamespace);
  if (existingInFlight) {
    return existingInFlight;
  }

  const fetchPromise = (async (): Promise<readonly string[]> => {
    try {
      // Download the instrument list.
      const result = await fetchInstrumentCatalogResponse(cacheNamespace);

      // The download worked:
      if (result.ok) {
        // read the answer, but only if it still belongs to this session. The function below gets the
        // data:
        return commitApiJson(result, cacheNamespace, (data) => {
        // The answer can be an object...
        const record = data && typeof data === 'object' && !Array.isArray(data)
          ? data as Record<string, unknown>
          : null;

        // ...with the list in its "instruments" field, or the answer is the list itself. Anything
        // else counts as an empty list.
        const list: unknown[] = Array.isArray(data)
          ? data
          : Array.isArray(record?.instruments)
            ? record.instruments
            : [];

        // Take the symbol name of each item. An item can be the name itself (text) or an object with
        // a "symbol" field. Empty values are dropped.
        const symbols = list
          .map((it) => (
            typeof it === 'string'
              ? it
              : it && typeof it === 'object' && !Array.isArray(it)
                ? (it as Record<string, unknown>).symbol
                : undefined
          ))
          .filter((s): s is string => typeof s === 'string' && s.length > 0);

          // Build the saved entry: the names without duplicates, and the time. Both are frozen
          // (read-only).
          const entry = Object.freeze({
            symbols: Object.freeze(Array.from(new Set(symbols))),
            cachedAt: Date.now(),
          });

          // Save it for this session...
          instrumentCaches.set(cacheNamespace, entry);

          // ...and return the names.
          return entry.symbols;
        });
      }
    } catch (err) {
      // The download failed (for example the phone is offline):
      // Never turn an epoch mismatch into a symbol fallback for a new broker.
      // This line throws an error when the session changed in the meantime. So a failed download
      // never mixes two sessions.
      getCurrentCacheEntry(cacheNamespace);

      // Expected when offline; the caller falls back to the raw symbol.
      // In development builds only, write a short log line. Private values are hidden.
      if (typeof __DEV__ !== 'undefined' && __DEV__) {
        console.log(
          '[RTX5 Order] instruments fetch failed:',
          redactSensitiveString(err instanceof Error ? err.message : String(err ?? 'Unknown error')),
        );
      }
    }

    // Return the saved list (if it is still fresh), otherwise an empty list.
    return getCurrentCacheEntry(cacheNamespace)?.symbols ?? [];
  })();

  inFlightInstrumentFetches.set(cacheNamespace, fetchPromise);
  try {
    return await fetchPromise;
  } finally {
    if (inFlightInstrumentFetches.get(cacheNamespace) === fetchPromise) {
      inFlightInstrumentFetches.delete(cacheNamespace);
    }
  }
}

// Finds the broker's spelling of a symbol in a list of names. Returns null when there is none.
function matchBrokerSymbolFromList(symbol: string, instruments: readonly string[]): string | null {
  // The symbol without spaces around it.
  const raw = (symbol ?? '').trim();

  // Nothing to look for, or an empty list: no match.
  if (!raw || instruments.length === 0) return null;

  // The exact spelling is in the list: use it.
  if (instruments.includes(raw)) return raw;

  // Otherwise compare standard keys: find a name with the same standard key (the same instrument,
  // written differently).
  const targetBase = normalizeSymbol(raw);

  return instruments.find((inst) => normalizeSymbol(inst) === targetBase) ?? null;
}

// Quick lookup in the saved list only. It never downloads anything, so it never slows down a BUY or
// SELL tap. Returns null when nothing is saved yet.
/**
 * Synchronous lookup against the already-warmed instrument catalog.
 * The order path uses this to avoid putting GET /instruments in front of
 * every BUY/SELL tap when the cache is cold.
 */
export function resolveBrokerSymbolFromCache(
  // Symbol string to look up in the cached instrument list.
  symbol: string,

  // Session namespace whose cached instrument list should be searched.
  cacheNamespace: string,
): string | null {
  // The fresh saved list of this session (or null).
  const entry = getCurrentCacheEntry(cacheNamespace);

  // Look for the symbol in it.
  return entry ? matchBrokerSymbolFromList(symbol, entry.symbols) : null;
}

// Finds the exact spelling the server accepts. It downloads the list when needed. If no match is
// found, the caller's own spelling is returned.
/**
 * Resolve the caller's symbol to the exact string the backend recognises.
 * Priority:
 *   1. Exact match (already valid).
 *   2. The catalog spelling whose exact identity key equals the caller's key.
 *   3. Falls back to the caller's original symbol if the catalog is empty
 *      or the symbol isn't in it.
 */
export async function resolveBrokerSymbol(
  // Symbol string requested by the caller.
  symbol: string,

  // Session namespace used to scope the instrument catalog request and cache.
  cacheNamespace: string,
): Promise<string> {
  // The symbol without spaces around it.
  const raw = (symbol ?? '').trim();

  // An empty symbol stays empty.
  if (!raw) return raw;

  // The instrument names (saved, or downloaded now).
  const instruments = await fetchInstrumentsCached(cacheNamespace);

  // Look for the broker's spelling.
  const match = matchBrokerSymbolFromList(raw, instruments);

  // Found: use it.
  if (match) {
    // Return the matched broker-authoritative symbol spelling.
    return match;
  }

  // Not found: keep the caller's spelling.
  return raw;
}

// Forgets all saved lists. It is called when the login session changes, and by tests.
export function resetBrokerSymbolResolverCache(): void {
  // Clear all per-session instrument catalog cache entries and in-flight coalescers.
  instrumentCaches.clear();
  inFlightInstrumentFetches.clear();
}
