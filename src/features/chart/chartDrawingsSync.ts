// =============================================================================
// FILE: src/features/chart/chartDrawingsSync.ts
//
// Cross-device server-side chart drawing sync coordinator for `rtx5-gateway`:
//   - Hydrates per-(broker_id, account_login, UPPER(symbol)) local cache fast
//     and fetches authoritative drawings via `GET /api/v2/chart-state/drawings?symbol=<SYM>`.
//   - Serializes per-symbol `PUT` saves (`{ drawings, drawings_hidden, expected_revision, client_id }`)
//     and `DELETE` clears (`?symbol=<SYM>&expected_revision=N&client_id=<id>`).
//   - Reconciles `409 REVISION_CONFLICT` by replacing local state with the
//     server's returned latest `revision`, `drawings`, and `drawings_hidden`
//     without echoing a redundant `PUT`.
//   - Applies `/ws/v2` `drawings.<account_login>` events (`drawing_updated`,
//     `drawings_cleared`, or `refetch_required: true` -> `GET`) live while
//     ignoring own `origin_client_id`.
//   - Enforces strict session/account isolation on every async callback and
//     tears down cleanly on account switch or logout.
// =============================================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  chartDrawingsApi,
  getChartDrawingsClientId,
  type ChartDrawingsClearResult,
  type ChartDrawingsFetchResult,
  type ChartDrawingsSaveResult,
} from '../../api/chartDrawings';
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
  type ActiveBrokerSessionCapture,
  type ActiveBrokerSessionIdentity,
} from '../../state/activeBrokerSession';
import {
  readScopedSymbolDrawings,
  resolveChartDrawingCacheScope,
  writeScopedSymbolDrawings,
  getChartDrawingScopeId,
  type ChartDrawingCacheScope,
  type ChartDrawingsStorageAdapter,
  type ScopedCachedSymbolDrawings,
} from './chartDrawingsCache';
import {
  normalizeServerDrawingSymbol,
  type ServerChartDrawingsState,
} from './chartDrawingWireFormat';
import {
  getChartDrawingBucketKey,
  sanitizePersistedChartDrawings,
  type PersistedChartDrawing,
} from './drawingPersistence';

export type ChartDrawingRealtimeEvent = Readonly<{
  kind: 'updated' | 'cleared';
  symbol: string;
  revision?: number;
  originClientId?: string;
  refetchRequired: boolean;
  hasDrawings: boolean;
  drawings: PersistedChartDrawing[];
  hasDrawingsHidden: boolean;
  drawingsHidden?: boolean;
}>;

export type ChartDrawingsRealtimeResult = Readonly<{
  applied: boolean;
  reason?:
    | 'stale_session'
    | 'own_client_id'
    | 'missing_symbol'
    | 'stale_revision'
    | 'updated'
    | 'cleared'
    | 'refetched';
}>;

export type ChartDrawingsStoreBridge = Readonly<{
  getChartSymbol: () => string;
  getChartHideAll: () => boolean;
  getDrawingsForSymbol: (symbol: string) => PersistedChartDrawing[];
  applyRemoteDrawings: (input: {
    symbol: string;
    drawings: PersistedChartDrawing[];
    drawingsHidden?: boolean;
  }) => void;
  clearInMemoryDrawingsForSessionSwitch: () => void;
}>;

export type ChartDrawingsApiSubset = Readonly<{
  fetchDrawings: (symbol: string, options?: { signal?: AbortSignal }) => Promise<ChartDrawingsFetchResult>;
  saveDrawings: (input: {
    symbol: string;
    drawings: readonly PersistedChartDrawing[];
    drawingsHidden: boolean;
    expectedRevision: number;
    clientId?: string;
    signal?: AbortSignal;
  }) => Promise<ChartDrawingsSaveResult>;
  clearDrawings: (input: {
    symbol: string;
    expectedRevision: number;
    clientId?: string;
    signal?: AbortSignal;
  }) => Promise<ChartDrawingsClearResult>;
}>;

type PendingMutation =
  | { kind: 'save'; drawings: PersistedChartDrawing[]; drawingsHidden: boolean }
  | { kind: 'clear' };

type SymbolSyncEntry = {
  scope: ChartDrawingCacheScope;
  symbol: string;
  revision: number;
  drawingsHidden: boolean;
  hasHiddenValue: boolean;
  loadedFromServer: boolean;
  hydratedFromCache: boolean;
  loadPromise: Promise<ServerChartDrawingsState | null> | null;
  saveTimer: ReturnType<typeof setTimeout> | null;
  pendingMutation: PendingMutation | null;
  mutationInFlight: boolean;
  inFlightPromise: Promise<void> | null;
};

export type ChartDrawingsSyncControllerOptions = Readonly<{
  api?: ChartDrawingsApiSubset;
  storage?: ChartDrawingsStorageAdapter;
  getClientId?: () => string;
  getActiveSession?: () => ActiveBrokerSessionCapture | null;
  isSessionCurrent?: (identity: ActiveBrokerSessionIdentity) => boolean;
  saveDebounceMs?: number;
}>;

const DEFAULT_SAVE_DEBOUNCE_MS = 400;

function isOfflineNetworkSafe(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const nq = require('../../utils/networkQuality') as { isOfflineNetwork?: () => boolean };
    return Boolean(nq?.isOfflineNetwork?.());
  } catch {
    return false;
  }
}

export function createChartDrawingsSyncController(
  options: ChartDrawingsSyncControllerOptions = {},
) {
  const api = options.api ?? chartDrawingsApi;
  const storage = options.storage ?? AsyncStorage;
  const getClientId = options.getClientId ?? getChartDrawingsClientId;
  const getActiveSession = options.getActiveSession ?? captureActiveBrokerSession;
  const isSessionCurrent = options.isSessionCurrent ?? isActiveBrokerSessionCurrent;
  const saveDebounceMs = options.saveDebounceMs ?? DEFAULT_SAVE_DEBOUNCE_MS;

  let storeBridge: ChartDrawingsStoreBridge | null = null;
  let lastReconnectRefreshAt = 0;

  // Map keyed by `${scopeId}::${UPPER(symbol)}`.
  const entries = new Map<string, SymbolSyncEntry>();

  const makeEntryKey = (scope: ChartDrawingCacheScope, upperSymbol: string): string =>
    `${getChartDrawingScopeId(scope)}::${upperSymbol}`;

  const getOrCreateEntry = (
    scope: ChartDrawingCacheScope,
    upperSymbol: string,
  ): SymbolSyncEntry => {
    const key = makeEntryKey(scope, upperSymbol);
    const existing = entries.get(key);
    if (existing) {
      return existing;
    }
    const created: SymbolSyncEntry = {
      scope,
      symbol: upperSymbol,
      revision: 0,
      drawingsHidden: false,
      hasHiddenValue: false,
      loadedFromServer: false,
      hydratedFromCache: false,
      loadPromise: null,
      saveTimer: null,
      pendingMutation: null,
      mutationInFlight: false,
      inFlightPromise: null,
    };
    entries.set(key, created);
    return created;
  };

  const resolveCurrentScopeAndIdentity = (): {
    scope: ChartDrawingCacheScope;
    identity: ActiveBrokerSessionIdentity | null;
  } => {
    const capture = getActiveSession();
    if (capture?.session?.brokerId && capture?.session?.accountLogin && capture.credentials.accessToken) {
      return {
        scope: resolveChartDrawingCacheScope({
          brokerId: capture.session.brokerId,
          accountLogin: capture.session.accountLogin,
          isLoggedIn: true,
        }),
        identity: getActiveBrokerSessionIdentity(capture.session),
      };
    }
    return {
      scope: resolveChartDrawingCacheScope(null),
      identity: null,
    };
  };

  const cancelEntryTimer = (entry: SymbolSyncEntry) => {
    if (entry.saveTimer !== null) {
      clearTimeout(entry.saveTimer);
      entry.saveTimer = null;
    }
  };

  const applyAuthoritativeState = async (
    entry: SymbolSyncEntry,
    state: ServerChartDrawingsState,
    identity: ActiveBrokerSessionIdentity | null,
  ): Promise<void> => {
    if (identity && !isSessionCurrent(identity)) {
      return;
    }
    entry.revision = state.revision;
    entry.drawingsHidden = state.drawingsHidden;
    entry.hasHiddenValue = true;
    entry.loadedFromServer = true;
    entry.hydratedFromCache = true;

    storeBridge?.applyRemoteDrawings({
      symbol: entry.symbol,
      drawings: state.drawings,
      drawingsHidden: state.drawingsHidden,
    });

    await writeScopedSymbolDrawings(
      entry.scope,
      {
        symbol: entry.symbol,
        revision: state.revision,
        drawings: state.drawings,
        drawingsHidden: state.drawingsHidden,
        updatedAt: state.updatedAt ?? Date.now(),
      },
      storage,
    );
  };

  const hydrateEntryFromLocalCacheIfNeeded = async (
    entry: SymbolSyncEntry,
    identity: ActiveBrokerSessionIdentity | null,
  ): Promise<ScopedCachedSymbolDrawings | null> => {
    if (entry.hydratedFromCache) {
      return null;
    }
    const cached = await readScopedSymbolDrawings(entry.scope, entry.symbol, storage);
    if (identity && !isSessionCurrent(identity)) {
      return null;
    }
    entry.hydratedFromCache = true;
    if (!cached) {
      return null;
    }

    if (!entry.loadedFromServer && cached.revision >= entry.revision) {
      entry.revision = cached.revision;
      if (!entry.hasHiddenValue) {
        entry.drawingsHidden = cached.drawingsHidden;
        entry.hasHiddenValue = true;
      }
    }

    if (!entry.loadedFromServer && !entry.pendingMutation && !entry.mutationInFlight) {
      const existingInStore = storeBridge?.getDrawingsForSymbol(entry.symbol) ?? [];
      if (existingInStore.length === 0 && (cached.drawings.length > 0 || cached.drawingsHidden)) {
        storeBridge?.applyRemoteDrawings({
          symbol: entry.symbol,
          drawings: cached.drawings,
          drawingsHidden: cached.drawingsHidden,
        });
      }
    }

    return cached;
  };

  const ensureSymbolDrawingsLoaded = async (
    symbol: string,
    loadOptions?: { force?: boolean },
  ): Promise<ServerChartDrawingsState | null> => {
    const upperSymbol = normalizeServerDrawingSymbol(symbol);
    if (!upperSymbol) return null;

    const { scope, identity } = resolveCurrentScopeAndIdentity();
    const entry = getOrCreateEntry(scope, upperSymbol);

    await hydrateEntryFromLocalCacheIfNeeded(entry, identity);

    // Guest/logged-out mode stays strictly local-only in the isolated guest scope.
    if (!scope.authenticated || !identity) {
      return null;
    }

    if (entry.loadedFromServer && !loadOptions?.force) {
      return Object.freeze({
        symbol: upperSymbol,
        revision: entry.revision,
        drawings: storeBridge?.getDrawingsForSymbol(upperSymbol) ?? [],
        drawingsHidden: entry.drawingsHidden,
      });
    }

    if (entry.loadPromise && !loadOptions?.force) {
      return entry.loadPromise;
    }

    if (isOfflineNetworkSafe()) {
      return null;
    }

    let requestPromise: Promise<ServerChartDrawingsState | null> | null = null;
    requestPromise = (async (): Promise<ServerChartDrawingsState | null> => {
      try {
        const result = await api.fetchDrawings(upperSymbol);
        if (!isSessionCurrent(result.identity)) {
          return null;
        }
        // Re-check entry still belongs to the active map (wasn't cleared by resetSession).
        if (entries.get(makeEntryKey(scope, upperSymbol)) !== entry) {
          return null;
        }

        // If the user already queued a local edit while initial GET was in flight
        // and this is not a forced refetch (e.g. `refetch_required: true`), adopt
        // the server revision without clobbering their in-progress local edits.
        if (!loadOptions?.force && (entry.pendingMutation !== null || entry.mutationInFlight)) {
          entry.revision = Math.max(entry.revision, result.state.revision);
          entry.loadedFromServer = true;
          return result.state;
        }

        if (loadOptions?.force) {
          cancelEntryTimer(entry);
          entry.pendingMutation = null;
        }

        await applyAuthoritativeState(entry, result.state, result.identity);
        return result.state;
      } catch (error) {
        if (error && typeof error === 'object' && (error as { name?: string }).name === 'StaleBrokerSessionError') {
          return null;
        }
        if (error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError') {
          return null;
        }
        console.warn('[ChartDrawingsSync] Failed to load server drawings', {
          symbol: upperSymbol,
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      } finally {
        if (entry.loadPromise === requestPromise) {
          entry.loadPromise = null;
        }
      }
    })();

    entry.loadPromise = requestPromise;
    return requestPromise;
  };

  const executeMutationLoop = async (entry: SymbolSyncEntry): Promise<void> => {
    if (entry.mutationInFlight) {
      return entry.inFlightPromise ?? undefined;
    }

    const run = (async () => {
      entry.mutationInFlight = true;
      try {
        while (entry.pendingMutation !== null) {
          const { scope, identity } = resolveCurrentScopeAndIdentity();
          if (
            !scope.authenticated ||
            !identity ||
            getChartDrawingScopeId(scope) !== getChartDrawingScopeId(entry.scope)
          ) {
            entry.pendingMutation = null;
            return;
          }

          if (entries.get(makeEntryKey(entry.scope, entry.symbol)) !== entry) {
            entry.pendingMutation = null;
            return;
          }

          // If initial GET is currently in flight, wait briefly for its revision
          // so the very first PUT doesn't race with `expected_revision: 0`.
          if (entry.loadPromise) {
            try {
              await entry.loadPromise;
            } catch {
              // Proceed with current revision; 409 reconciles if server differs.
            }
          }

          if (!isSessionCurrent(identity)) {
            entry.pendingMutation = null;
            return;
          }

          const mutation = entry.pendingMutation;
          if (!mutation) return;
          entry.pendingMutation = null;

          if (isOfflineNetworkSafe()) {
            return;
          }

          const clientId = getClientId();

          try {
            if (mutation.kind === 'clear') {
              const result = await api.clearDrawings({
                symbol: entry.symbol,
                expectedRevision: entry.revision,
                clientId,
              });
              if (!isSessionCurrent(result.identity)) return;
              if (entries.get(makeEntryKey(entry.scope, entry.symbol)) !== entry) return;

              if (result.status === 'conflict') {
                // 409 REVISION_CONFLICT: replace local state with latest server revision/drawings/hidden.
                entry.pendingMutation = null;
                await applyAuthoritativeState(entry, result.state, result.identity);
                return;
              }

              entry.revision = result.state.revision;
              entry.drawingsHidden = result.state.drawingsHidden;
              entry.hasHiddenValue = true;
              entry.loadedFromServer = true;

              await writeScopedSymbolDrawings(
                entry.scope,
                {
                  symbol: entry.symbol,
                  revision: result.state.revision,
                  drawings: [],
                  drawingsHidden: result.state.drawingsHidden,
                  updatedAt: result.state.updatedAt ?? Date.now(),
                },
                storage,
              );
            } else {
              const result = await api.saveDrawings({
                symbol: entry.symbol,
                drawings: mutation.drawings,
                drawingsHidden: mutation.drawingsHidden,
                expectedRevision: entry.revision,
                clientId,
              });
              if (!isSessionCurrent(result.identity)) return;
              if (entries.get(makeEntryKey(entry.scope, entry.symbol)) !== entry) return;

              if (result.status === 'conflict') {
                // 409 REVISION_CONFLICT: replace local state with latest server revision/drawings/hidden.
                entry.pendingMutation = null;
                await applyAuthoritativeState(entry, result.state, result.identity);
                return;
              }

              entry.revision = result.state.revision;
              entry.drawingsHidden = result.state.drawingsHidden;
              entry.hasHiddenValue = true;
              entry.loadedFromServer = true;

              await writeScopedSymbolDrawings(
                entry.scope,
                {
                  symbol: entry.symbol,
                  revision: result.state.revision,
                  drawings: result.state.drawings,
                  drawingsHidden: result.state.drawingsHidden,
                  updatedAt: result.state.updatedAt ?? Date.now(),
                },
                storage,
              );
            }
          } catch (error) {
            if (
              error &&
              typeof error === 'object' &&
              ((error as { name?: string }).name === 'StaleBrokerSessionError' ||
                (error as { name?: string }).name === 'AbortError')
            ) {
              entry.pendingMutation = null;
              return;
            }
            console.warn('[ChartDrawingsSync] Failed to sync drawing mutation', {
              symbol: entry.symbol,
              kind: mutation.kind,
              error: error instanceof Error ? error.message : String(error),
            });
            return;
          }
        }
      } finally {
        entry.mutationInFlight = false;
        entry.inFlightPromise = null;
      }
    })();

    entry.inFlightPromise = run;
    return run;
  };

  const scheduleMutationFlush = (entry: SymbolSyncEntry, immediate: boolean): void => {
    cancelEntryTimer(entry);
    if (immediate || saveDebounceMs <= 0) {
      void executeMutationLoop(entry);
      return;
    }
    entry.saveTimer = setTimeout(() => {
      entry.saveTimer = null;
      void executeMutationLoop(entry);
    }, saveDebounceMs);
    (entry.saveTimer as { unref?: () => void }).unref?.();
  };

  const syncLocalDrawingsSave = (
    symbol: string,
    drawings: readonly PersistedChartDrawing[],
    saveOptions?: { drawingsHidden?: boolean; immediate?: boolean },
  ): void => {
    const upperSymbol = normalizeServerDrawingSymbol(symbol);
    if (!upperSymbol) return;

    const { scope } = resolveCurrentScopeAndIdentity();
    const entry = getOrCreateEntry(scope, upperSymbol);
    const sanitized = sanitizePersistedChartDrawings(drawings);
    const nextHidden =
      typeof saveOptions?.drawingsHidden === 'boolean'
        ? saveOptions.drawingsHidden
        : entry.hasHiddenValue
          ? entry.drawingsHidden
          : getChartDrawingBucketKey(storeBridge?.getChartSymbol() ?? '') ===
              getChartDrawingBucketKey(upperSymbol)
            ? Boolean(storeBridge?.getChartHideAll())
            : false;

    entry.drawingsHidden = nextHidden;
    entry.hasHiddenValue = true;

    // Persist immediately to scoped local cache (never device-global).
    void writeScopedSymbolDrawings(
      scope,
      {
        symbol: upperSymbol,
        revision: entry.revision,
        drawings: sanitized,
        drawingsHidden: nextHidden,
        updatedAt: Date.now(),
      },
      storage,
    );

    if (!scope.authenticated) {
      return;
    }

    entry.pendingMutation = {
      kind: 'save',
      drawings: sanitized,
      drawingsHidden: nextHidden,
    };
    scheduleMutationFlush(entry, Boolean(saveOptions?.immediate));
  };

  const syncLocalDrawingsHidden = (symbol: string, drawingsHidden: boolean): void => {
    const upperSymbol = normalizeServerDrawingSymbol(symbol);
    if (!upperSymbol) return;
    const currentDrawings = storeBridge?.getDrawingsForSymbol(upperSymbol) ?? [];
    syncLocalDrawingsSave(upperSymbol, currentDrawings, {
      drawingsHidden: Boolean(drawingsHidden),
      immediate: true,
    });
  };

  const syncLocalDrawingsClear = (symbol: string): void => {
    const upperSymbol = normalizeServerDrawingSymbol(symbol);
    if (!upperSymbol) return;

    const { scope } = resolveCurrentScopeAndIdentity();
    const entry = getOrCreateEntry(scope, upperSymbol);

    cancelEntryTimer(entry);
    entry.drawingsHidden = false;
    entry.hasHiddenValue = true;

    // Persist empty bucket to scoped local cache immediately.
    void writeScopedSymbolDrawings(
      scope,
      {
        symbol: upperSymbol,
        revision: entry.revision,
        drawings: [],
        drawingsHidden: false,
        updatedAt: Date.now(),
      },
      storage,
    );

    if (!scope.authenticated) {
      return;
    }

    entry.pendingMutation = { kind: 'clear' };
    scheduleMutationFlush(entry, true);
  };

  const handleRealtimeEvent = async (
    event: ChartDrawingRealtimeEvent,
    identity: ActiveBrokerSessionIdentity,
  ): Promise<ChartDrawingsRealtimeResult> => {
    if (!isSessionCurrent(identity)) {
      return Object.freeze({ applied: false, reason: 'stale_session' as const });
    }

    const ownClientId = getClientId();
    if (event.originClientId && ownClientId && event.originClientId === ownClientId) {
      return Object.freeze({ applied: false, reason: 'own_client_id' as const });
    }

    const upperSymbol = normalizeServerDrawingSymbol(event.symbol);
    if (!upperSymbol) {
      return Object.freeze({ applied: false, reason: 'missing_symbol' as const });
    }

    const scope = resolveChartDrawingCacheScope({
      brokerId: identity.brokerId,
      accountLogin: identity.accountLogin,
      isLoggedIn: true,
    });
    const entry = getOrCreateEntry(scope, upperSymbol);

    if (event.refetchRequired) {
      cancelEntryTimer(entry);
      entry.pendingMutation = null;
      await ensureSymbolDrawingsLoaded(upperSymbol, { force: true });
      return Object.freeze({ applied: true, reason: 'refetched' as const });
    }

    if (
      event.revision !== undefined &&
      entry.loadedFromServer &&
      event.revision < entry.revision
    ) {
      return Object.freeze({ applied: false, reason: 'stale_revision' as const });
    }

    if (event.kind === 'cleared') {
      cancelEntryTimer(entry);
      entry.pendingMutation = null;
      const nextRevision = event.revision ?? entry.revision + 1;
      const nextHidden = event.hasDrawingsHidden ? Boolean(event.drawingsHidden) : false;

      await applyAuthoritativeState(
        entry,
        Object.freeze({
          symbol: upperSymbol,
          revision: nextRevision,
          drawings: [],
          drawingsHidden: nextHidden,
        }),
        identity,
      );
      return Object.freeze({ applied: true, reason: 'cleared' as const });
    }

    // `drawing_updated` without an inline drawings array or hidden flag -> refetch cleanly via GET.
    if (!event.hasDrawings && !event.hasDrawingsHidden) {
      cancelEntryTimer(entry);
      entry.pendingMutation = null;
      await ensureSymbolDrawingsLoaded(upperSymbol, { force: true });
      return Object.freeze({ applied: true, reason: 'refetched' as const });
    }

    cancelEntryTimer(entry);
    entry.pendingMutation = null;
    const nextRevision = event.revision ?? entry.revision + 1;
    const nextDrawings = event.hasDrawings
      ? event.drawings
      : storeBridge?.getDrawingsForSymbol(upperSymbol) ?? [];
    const nextHidden = event.hasDrawingsHidden
      ? Boolean(event.drawingsHidden)
      : entry.drawingsHidden;

    await applyAuthoritativeState(
      entry,
      Object.freeze({
        symbol: upperSymbol,
        revision: nextRevision,
        drawings: nextDrawings,
        drawingsHidden: nextHidden,
      }),
      identity,
    );
    return Object.freeze({ applied: true, reason: 'updated' as const });
  };

  const seedFromHydratedCacheEntries = (
    scope: ChartDrawingCacheScope,
    entriesBySymbol: Record<string, ScopedCachedSymbolDrawings>,
  ): void => {
    for (const [upperSymbol, cached] of Object.entries(entriesBySymbol)) {
      const entry = getOrCreateEntry(scope, upperSymbol);
      entry.hydratedFromCache = true;
      if (!entry.loadedFromServer && cached.revision >= entry.revision) {
        entry.revision = cached.revision;
      }
      if (!entry.hasHiddenValue) {
        entry.drawingsHidden = cached.drawingsHidden;
        entry.hasHiddenValue = true;
      }
    }
  };

  const getCachedHiddenForSymbol = (symbol: string): boolean | undefined => {
    const upperSymbol = normalizeServerDrawingSymbol(symbol);
    if (!upperSymbol) return undefined;
    const { scope } = resolveCurrentScopeAndIdentity();
    const entry = entries.get(makeEntryKey(scope, upperSymbol));
    return entry?.hasHiddenValue ? entry.drawingsHidden : undefined;
  };

  const getSymbolRevision = (symbol: string): number => {
    const upperSymbol = normalizeServerDrawingSymbol(symbol);
    if (!upperSymbol) return 0;
    const { scope } = resolveCurrentScopeAndIdentity();
    const entry = entries.get(makeEntryKey(scope, upperSymbol));
    return entry?.revision ?? 0;
  };

  const flushPendingMutations = async (): Promise<void> => {
    const pendingFlushes: Promise<void>[] = [];
    for (const entry of entries.values()) {
      if (entry.saveTimer !== null) {
        cancelEntryTimer(entry);
        if (entry.pendingMutation !== null) {
          pendingFlushes.push(executeMutationLoop(entry));
        }
      } else if (entry.inFlightPromise) {
        pendingFlushes.push(entry.inFlightPromise);
      }
    }
    if (pendingFlushes.length > 0) {
      await Promise.allSettled(pendingFlushes);
    }
  };

  const resetSession = (resetOptions?: { clearStore?: boolean }): void => {
    for (const entry of entries.values()) {
      cancelEntryTimer(entry);
      entry.pendingMutation = null;
      entry.loadPromise = null;
    }
    entries.clear();
    lastReconnectRefreshAt = 0;

    if (resetOptions?.clearStore !== false) {
      storeBridge?.clearInMemoryDrawingsForSessionSwitch();
    }
  };

  const refreshActiveSymbolOnReconnect = (): void => {
    const now = Date.now();
    if (now - lastReconnectRefreshAt < 2_000) {
      return;
    }
    const activeSymbol = normalizeServerDrawingSymbol(storeBridge?.getChartSymbol());
    if (!activeSymbol) return;
    lastReconnectRefreshAt = now;
    void ensureSymbolDrawingsLoaded(activeSymbol, { force: true });
  };

  return {
    registerStoreBridge(bridge: ChartDrawingsStoreBridge | null): void {
      storeBridge = bridge;
    },
    ensureSymbolDrawingsLoaded,
    syncLocalDrawingsSave,
    syncLocalDrawingsHidden,
    syncLocalDrawingsClear,
    handleRealtimeEvent,
    seedFromHydratedCacheEntries,
    getCachedHiddenForSymbol,
    getSymbolRevision,
    flushPendingMutations,
    resetSession,
    refreshActiveSymbolOnReconnect,
  };
}

export const chartDrawingsSync = createChartDrawingsSyncController();
