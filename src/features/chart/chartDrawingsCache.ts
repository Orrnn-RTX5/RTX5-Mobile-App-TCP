// =============================================================================
// FILE: src/features/chart/chartDrawingsCache.ts
//
// Local AsyncStorage persistence for chart drawings, strictly scoped by
// `(broker_id, account_login, UPPER(symbol))` so drawings NEVER leak across
// accounts, brokers, or guest/authenticated boundaries.
//
// Replaces the legacy device-global `rtx5-chart-drawing-records-v1` key.
// Each scoped entry stores `{ symbol, revision, drawings, drawings_hidden, updatedAt }`
// so optimistic concurrency revisions and per-symbol visibility survive restarts.
// =============================================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { captureActiveBrokerSession } from '../../state/activeBrokerSession';
import {
  isAsyncStorageCapacityError,
  pruneObsoleteSessionCaches,
} from '../../state/sessionCacheStorage';
import {
  normalizeIncomingChartDrawings,
  normalizeServerDrawingSymbol,
} from './chartDrawingWireFormat';
import {
  getChartDrawingBucketKey,
  sanitizePersistedChartDrawings,
  type PersistedChartDrawing,
  type PersistedChartDrawingsBySymbol,
} from './drawingPersistence';

export const SCOPED_CHART_DRAWINGS_STORAGE_PREFIX = 'rtx5-chart-drawings-v2';

export type ChartDrawingCacheScope = Readonly<{
  brokerId: string;
  accountLogin: string;
  authenticated: boolean;
}>;

export type ScopedCachedSymbolDrawings = Readonly<{
  symbol: string;
  revision: number;
  drawings: PersistedChartDrawing[];
  drawingsHidden: boolean;
  updatedAt: number;
}>;

export type ChartDrawingsStorageAdapter = Pick<
  typeof AsyncStorage,
  'getItem' | 'setItem' | 'removeItem' | 'getAllKeys' | 'multiGet'
>;

export type ScopedAccountDrawingsHydration = Readonly<{
  recordsBySymbol: PersistedChartDrawingsBySymbol;
  entriesBySymbol: Record<string, ScopedCachedSymbolDrawings>;
}>;

const GUEST_SCOPE: ChartDrawingCacheScope = Object.freeze({
  brokerId: 'guest',
  accountLogin: 'guest',
  authenticated: false,
});

/**
 * Resolves a canonical `(broker_id, account_login)` cache scope.
 * Unauthenticated / incomplete identities always map to the isolated guest scope.
 */
export function resolveChartDrawingCacheScope(input?: {
  brokerId?: string | null;
  accountLogin?: string | null;
  isLoggedIn?: boolean;
} | null): ChartDrawingCacheScope {
  if (!input || input.isLoggedIn === false) {
    return GUEST_SCOPE;
  }
  const brokerId = String(input.brokerId ?? '').trim().toLowerCase();
  const accountLogin = String(input.accountLogin ?? '').trim();
  if (!brokerId || !accountLogin) {
    return GUEST_SCOPE;
  }
  return Object.freeze({
    brokerId,
    accountLogin,
    authenticated: true,
  });
}

/**
 * Resolves the active scope from `activeBrokerSession` (authoritative), falling
 * back to `fallback` during cold-start hydration before session restore completes.
 */
export function getActiveChartDrawingCacheScope(fallback?: {
  brokerId?: string | null;
  accountLogin?: string | null;
  isLoggedIn?: boolean;
} | null): ChartDrawingCacheScope {
  const capture = captureActiveBrokerSession();
  if (capture?.session?.brokerId && capture?.session?.accountLogin) {
    return resolveChartDrawingCacheScope({
      brokerId: capture.session.brokerId,
      accountLogin: capture.session.accountLogin,
      isLoggedIn: true,
    });
  }
  return resolveChartDrawingCacheScope(fallback);
}

/**
 * Stable string identifier for an account scope (`<broker_id>::<account_login>`).
 */
export function getChartDrawingScopeId(scope: ChartDrawingCacheScope): string {
  return scope.authenticated
    ? `${scope.brokerId}::${scope.accountLogin}`
    : 'guest::guest';
}

/**
 * AsyncStorage key prefix covering all symbols for one `(broker_id, account_login)` scope.
 */
export function buildScopedChartDrawingCachePrefix(scope: ChartDrawingCacheScope): string {
  if (!scope.authenticated) {
    return `${SCOPED_CHART_DRAWINGS_STORAGE_PREFIX}:guest:guest:`;
  }
  return `${SCOPED_CHART_DRAWINGS_STORAGE_PREFIX}:${encodeURIComponent(scope.brokerId)}:${encodeURIComponent(scope.accountLogin)}:`;
}

/**
 * AsyncStorage key scoped strictly by `(broker_id, account_login, UPPER(symbol))`.
 */
export function buildScopedChartDrawingStorageKey(
  scope: ChartDrawingCacheScope,
  symbol: string,
): string {
  const upperSymbol = normalizeServerDrawingSymbol(symbol) || 'DEFAULT';
  return `${buildScopedChartDrawingCachePrefix(scope)}${encodeURIComponent(upperSymbol)}`;
}

function parseScopedStorageValue(
  raw: string | null,
  fallbackSymbol: string,
): ScopedCachedSymbolDrawings | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const symbol = normalizeServerDrawingSymbol(
      typeof record.symbol === 'string' && record.symbol.trim()
        ? record.symbol
        : fallbackSymbol,
    );
    const rawRevision =
      typeof record.revision === 'number' && Number.isFinite(record.revision) && record.revision >= 0
        ? Math.floor(record.revision)
        : 0;
    const drawingsHidden =
      record.drawings_hidden === true || record.drawingsHidden === true;
    const drawings = normalizeIncomingChartDrawings(record.drawings, symbol);
    const updatedAt =
      typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)
        ? record.updatedAt
        : 0;

    return Object.freeze({
      symbol,
      revision: rawRevision,
      drawings,
      drawingsHidden,
      updatedAt,
    });
  } catch {
    return null;
  }
}

/**
 * Reads a single `(broker_id, account_login, UPPER(symbol))` cache entry.
 */
export async function readScopedSymbolDrawings(
  scope: ChartDrawingCacheScope,
  symbol: string,
  storage: ChartDrawingsStorageAdapter = AsyncStorage,
): Promise<ScopedCachedSymbolDrawings | null> {
  const upperSymbol = normalizeServerDrawingSymbol(symbol);
  if (!upperSymbol) return null;

  const key = buildScopedChartDrawingStorageKey(scope, upperSymbol);
  try {
    const raw = await storage.getItem(key);
    if (!raw) return null;
    const parsed = parseScopedStorageValue(raw, upperSymbol);
    if (!parsed) {
      void storage.removeItem(key).catch(() => {});
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Writes a single `(broker_id, account_login, UPPER(symbol))` cache entry.
 * Retries once after pruning obsolete session caches on Android/iOS SQLite capacity errors.
 */
export async function writeScopedSymbolDrawings(
  scope: ChartDrawingCacheScope,
  entry: {
    symbol: string;
    revision: number;
    drawings: readonly PersistedChartDrawing[];
    drawingsHidden: boolean;
    updatedAt?: number;
  },
  storage: ChartDrawingsStorageAdapter = AsyncStorage,
): Promise<void> {
  const upperSymbol = normalizeServerDrawingSymbol(entry.symbol);
  if (!upperSymbol) return;

  const key = buildScopedChartDrawingStorageKey(scope, upperSymbol);
  const payload = JSON.stringify({
    symbol: upperSymbol,
    revision:
      typeof entry.revision === 'number' && Number.isFinite(entry.revision) && entry.revision >= 0
        ? Math.floor(entry.revision)
        : 0,
    drawings: sanitizePersistedChartDrawings(entry.drawings),
    drawings_hidden: Boolean(entry.drawingsHidden),
    updatedAt: entry.updatedAt ?? Date.now(),
  });

  try {
    await storage.setItem(key, payload);
  } catch (error) {
    if (isAsyncStorageCapacityError(error)) {
      try {
        await pruneObsoleteSessionCaches(() => captureActiveBrokerSession()?.session.cacheNamespace);
        await storage.setItem(key, payload);
        return;
      } catch {
        // Fall through to non-fatal diagnostic below.
      }
    }
    console.error('[ChartDrawingsCache] Failed to persist scoped chart drawings', error);
  }
}

/**
 * Reads ALL cached symbol drawing buckets belonging exclusively to `scope`
 * (`(broker_id, account_login)`). Never reads keys from any other account,
 * broker, guest scope, or the legacy device-global key.
 */
export async function readAllScopedChartDrawingsForAccount(
  scope: ChartDrawingCacheScope,
  storage: ChartDrawingsStorageAdapter = AsyncStorage,
): Promise<ScopedAccountDrawingsHydration> {
  const prefix = buildScopedChartDrawingCachePrefix(scope);
  try {
    const allKeys = await storage.getAllKeys();
    const matchingKeys = allKeys.filter((key) => key.startsWith(prefix));
    if (matchingKeys.length === 0) {
      return Object.freeze({ recordsBySymbol: {}, entriesBySymbol: {} });
    }

    const pairs = await storage.multiGet(matchingKeys);
    const recordsBySymbol: PersistedChartDrawingsBySymbol = {};
    const entriesBySymbol: Record<string, ScopedCachedSymbolDrawings> = {};

    for (const [key, rawValue] of pairs) {
      const encodedSymbol = key.slice(prefix.length);
      let decodedSymbol = '';
      try {
        decodedSymbol = decodeURIComponent(encodedSymbol);
      } catch {
        decodedSymbol = encodedSymbol;
      }
      const upperSymbol = normalizeServerDrawingSymbol(decodedSymbol);
      if (!upperSymbol) continue;

      const parsed = parseScopedStorageValue(rawValue, upperSymbol);
      if (!parsed) {
        if (rawValue !== null) {
          void storage.removeItem(key).catch(() => {});
        }
        continue;
      }

      const bucketKey = getChartDrawingBucketKey(parsed.symbol || upperSymbol);
      recordsBySymbol[bucketKey] = parsed.drawings;
      entriesBySymbol[upperSymbol] = parsed;
    }

    return Object.freeze({ recordsBySymbol, entriesBySymbol });
  } catch (error) {
    console.error('[ChartDrawingsCache] Failed to hydrate scoped chart drawings', error);
    return Object.freeze({ recordsBySymbol: {}, entriesBySymbol: {} });
  }
}
