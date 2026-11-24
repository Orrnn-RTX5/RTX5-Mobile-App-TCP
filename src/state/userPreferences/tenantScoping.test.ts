import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const STORE_PATH = resolve(__dirname, 'store.ts');
const requireFromHere = createRequire(__filename);

const toPlain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function loadZustandFallback() {
  const create = () => (initializer: any) => {
    let state: Record<string, unknown> = {};
    const listeners = new Set<(s: any, prev: any) => void>();
    const get = () => state;
    const set = (partial: any, replace?: boolean) => {
      const nextPatch = typeof partial === 'function' ? partial(state) : partial;
      const prev = state;
      state = replace ? nextPatch : { ...state, ...nextPatch };
      for (const listener of listeners) {
        listener(state, prev);
      }
    };
    const api: any = {
      getState: get,
      setState: set,
      subscribe: (listener: (s: any, prev: any) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const hook: any = (selector?: (s: any) => unknown) => (selector ? selector(state) : state);
    Object.assign(hook, api);
    state = initializer(set, get, api);
    return hook;
  };
  return { create };
}

function loadZustandMiddlewareFallback() {
  const persist = (config: any, options: any) => (set: any, get: any, api: any) => {
    const partialize = options?.partialize ?? ((s: any) => s);
    const wrappedSet = (partial: any, replace?: boolean) => {
      set(partial, replace);
      const current = get();
      if (options?.storage?.setItem) {
        void Promise.resolve(
          options.storage.setItem(options.name, {
            state: partialize(current),
            version: options.version ?? 0,
          }),
        );
      }
    };
    const baseState = config(wrappedSet, get, api);
    const rehydrate = async () => {
      const rehydrateCallback = options?.onRehydrateStorage?.(get());
      try {
        const stored = options?.storage?.getItem ? await options.storage.getItem(options.name) : null;
        if (stored && stored.state !== undefined) {
          const migrated = options.migrate
            ? await options.migrate(stored.state, stored.version)
            : stored.state;
          const merged = options.merge ? options.merge(migrated, get()) : { ...get(), ...migrated };
          set(merged, true);
        }
        rehydrateCallback?.(get(), undefined);
      } catch (err) {
        rehydrateCallback?.(get(), err);
      }
    };
    api.persist = { rehydrate };
    queueMicrotask(() => {
      void rehydrate();
    });
    return baseState;
  };
  return { persist };
}

function tryRequireModule(specifier: string): unknown {
  try {
    return requireFromHere(specifier);
  } catch {
    if (specifier === 'zustand') return loadZustandFallback();
    if (specifier === 'zustand/middleware') return loadZustandMiddlewareFallback();
    throw new Error(`Missing module ${specifier}`);
  }
}

interface FakeAsyncStorageController {
  data: Map<string, string>;
  api: {
    getItem: (key: string) => Promise<string | null>;
    setItem: (key: string, value: string) => Promise<void>;
    removeItem: (key: string) => Promise<void>;
    multiRemove: (keys: string[]) => Promise<void>;
    getAllKeys: () => Promise<string[]>;
  };
}

function createFakeAsyncStorage(initial: Record<string, unknown> = {}): FakeAsyncStorageController {
  const data = new Map<string, string>();
  for (const [k, v] of Object.entries(initial)) {
    data.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  }

  return {
    data,
    api: {
      getItem: async (key: string) => (data.has(key) ? data.get(key)! : null),
      setItem: async (key: string, value: string) => {
        data.set(key, String(value));
      },
      removeItem: async (key: string) => {
        data.delete(key);
      },
      multiRemove: async (keys: string[]) => {
        for (const k of keys) data.delete(k);
      },
      getAllKeys: async () => Array.from(data.keys()),
    },
  };
}

interface SandboxOptions {
  initialStorage?: Record<string, unknown>;
  allowSessionRestore?: boolean;
}

function createStoreSandbox(options: SandboxOptions = {}) {
  const storage = createFakeAsyncStorage(options.initialStorage);
  let allowSessionRestore = options.allowSessionRestore ?? true;
  const moduleCache = new Map<string, { exports: Record<string, unknown> }>();

  const sharedContext: Record<string, unknown> = {
    console,
    setTimeout,
    clearTimeout,
    setImmediate,
    clearImmediate,
    Promise,
    JSON,
    Math,
    Date,
    Object,
    Array,
    Map,
    Set,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
  };

  function resolveTsFile(baseDir: string, request: string): string {
    const base = resolve(baseDir, request);
    const candidates = [base, `${base}.ts`, `${base}.tsx`, resolve(base, 'index.ts')];
    const match = candidates.find((candidate) => existsSync(candidate));
    if (!match) {
      throw new Error(`Could not resolve module '${request}' from '${baseDir}'`);
    }
    return match;
  }

  function loadModule(filePath: string): unknown {
    const cached = moduleCache.get(filePath);
    if (cached) {
      return cached.exports;
    }

    const mod = { exports: {} as Record<string, unknown> };
    moduleCache.set(filePath, mod);

    const sourceText = readFileSync(filePath, 'utf8');
    const transpiled = ts.transpileModule(sourceText, {
      fileName: filePath,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
        jsx: ts.JsxEmit.React,
      },
    }).outputText;

    const localDir = dirname(filePath);
    const localRequire = (specifier: string): unknown => {
      if (specifier === '@react-native-async-storage/async-storage') {
        return { __esModule: true, default: storage.api, ...storage.api };
      }
      if (specifier === 'zustand' || specifier === 'zustand/middleware') {
        return tryRequireModule(specifier);
      }
      if (specifier === 'react-native') {
        return {};
      }
      if (specifier === '../brokerSessionStorage') {
        return {
          migrateLegacyAuthSessionCredentials: async () =>
            allowSessionRestore
              ? {
                  accessToken: 'runtime-access-token',
                  refreshToken: 'runtime-refresh-token',
                  expiresAt: 1_900_000_000_000,
                }
              : null,
        };
      }
      if (specifier === '../sessionCacheStorage') {
        return {
          isAsyncStorageCapacityError: () => false,
          pruneObsoleteSessionCaches: async () => undefined,
        };
      }
      if (specifier === '../themeMode') {
        return { setImmediateThemeMode: () => undefined };
      }
      if (specifier === '../../config/orrnnDemoPublicMarket') {
        return {
          ORRNN_DEMO_PUBLIC_BROKER_ID: 'orrnn-demo',
          ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL: 'https://demo.invalid',
          resolveBrokerConnectionWithPublicDemoDefault: ({
            brokerId,
            serverUrl,
          }: {
            brokerId?: string;
            serverUrl?: string;
          }) => ({
            brokerId: brokerId || 'orrnn-demo',
            serverUrl: serverUrl || 'https://demo.invalid',
          }),
        };
      }
      if (specifier === '../../i18n/translations') {
        return {
          normalizeLanguageCode: (v: unknown) =>
            typeof v === 'string' && v.trim() ? v.trim() : 'en',
        };
      }
      if (specifier === '../../domain/candles/core/candles') {
        return {
          normalizeCandleHistoryTimeframe: (v: unknown) =>
            typeof v === 'string' && v.trim() ? v.trim() : 'M15',
        };
      }
      if (specifier === '../../utils/tradeVolume') {
        return {
          DEFAULT_TRADE_VOLUME: 0.01,
          normalizeTradeVolume: (v: unknown) => (typeof v === 'number' && v > 0 ? v : 0.01),
        };
      }
      if (specifier.startsWith('.')) {
        return loadModule(resolveTsFile(localDir, specifier));
      }
      return requireFromHere(specifier);
    };

    const fn = runInNewContext(
      `(function(exports, require, module, __filename, __dirname) {\n${transpiled}\n})`,
      sharedContext,
      { filename: filePath },
    ) as (
      exportsObj: Record<string, unknown>,
      reqFn: (id: string) => unknown,
      modObj: { exports: Record<string, unknown> },
      fName: string,
      dName: string,
    ) => void;

    fn(mod.exports, localRequire, mod, filePath, localDir);
    return mod.exports;
  }

  const storeExports = loadModule(STORE_PATH) as Record<string, any>;

  const flushMicrotasksAndPersist = async () => {
    await new Promise((r) => setTimeout(r, 25));
    if (typeof storeExports.flushPendingPreferenceWrites === 'function') {
      await storeExports.flushPendingPreferenceWrites();
    }
    await new Promise((r) => setTimeout(r, 25));
  };

  const waitForHydration = async () => {
    for (let i = 0; i < 40; i += 1) {
      if (storeExports.useUserPreferences.getState().hasHydrated) {
        await new Promise((r) => setTimeout(r, 15));
        return;
      }
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error('Timed out waiting for store hydration');
  };

  return {
    storeExports,
    storage,
    flushMicrotasksAndPersist,
    waitForHydration,
    setAllowSessionRestore: (next: boolean) => {
      allowSessionRestore = next;
    },
  };
}

const sampleDrawing = (id: string, label: string, symbol = 'EURUSD') => ({
  id,
  kind: 'trendline',
  symbol,
  label,
  hidden: false,
  locked: false,
  selected: false,
  reverse: false,
  points: [
    { time: 1_760_000_000, price: 1.08 },
    { time: 1_760_000_300, price: 1.09 },
  ],
});

const sampleIndicator = (id: string, indicatorId: string, symbol = 'EURUSD') => ({
  id,
  indicatorId,
  symbol,
  visible: true,
  params: { period: 14 },
});

const TOKENS = {
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  expires_at: 1_900_000_000_000,
};

test('switching (brokerId, accountLogin) strictly isolates cached drawings and indicators', async () => {
  const { storeExports, storage, flushMicrotasksAndPersist, waitForHydration } = createStoreSandbox();
  await waitForHydration();

  const store = storeExports.useUserPreferences;

  // Sign into BrokerA / Account 1001 and persist drawing + indicator on EURUSD.
  store.getState().login('1001', 'User A1', 'Server-A', TOKENS, 'BrokerA');
  store.getState().setChartSymbol('EURUSD');
  store.getState().setChartDrawingRecordsForSymbol('EURUSD', [sampleDrawing('d-a1', 'Trend A1')]);
  storeExports.setChartIndicatorRecordsForSymbol('EURUSD', [sampleIndicator('i-a1', 'rsi')]);
  await flushMicrotasksAndPersist();

  assert.deepEqual(toPlain(store.getState().chartDrawingRecordsBySymbol.EURUSD?.map((d: any) => d.id)), ['d-a1']);
  assert.deepEqual(
    toPlain(storeExports.getChartIndicatorRecordsForSymbol('EURUSD').map((i: any) => i.id)),
    ['i-a1'],
  );

  // Switch to BrokerA / Account 2002 (different login, same broker).
  store.getState().login('2002', 'User A2', 'Server-A', TOKENS, 'BrokerA');
  assert.deepEqual(toPlain(store.getState().chartDrawingRecordsBySymbol), {});
  assert.deepEqual(toPlain(store.getState().chartDrawings), []);
  assert.deepEqual(toPlain(storeExports.getChartIndicatorRecordsForSymbol('EURUSD')), []);

  store.getState().setChartDrawingRecordsForSymbol('EURUSD', [sampleDrawing('d-a2', 'Trend A2')]);
  storeExports.setChartIndicatorRecordsForSymbol('EURUSD', [sampleIndicator('i-a2', 'macd')]);
  await flushMicrotasksAndPersist();

  // Switch to BrokerB / Account 1001 (same numeric login, different brokerId).
  store.getState().login('1001', 'User B1', 'Server-B', TOKENS, 'BrokerB');
  assert.deepEqual(toPlain(store.getState().chartDrawingRecordsBySymbol), {});
  assert.deepEqual(toPlain(store.getState().chartDrawings), []);
  assert.deepEqual(toPlain(storeExports.getChartIndicatorRecordsForSymbol('EURUSD')), []);

  store.getState().setChartDrawingRecordsForSymbol('EURUSD', [sampleDrawing('d-b1', 'Trend B1')]);
  storeExports.setChartIndicatorRecordsForSymbol('EURUSD', [sampleIndicator('i-b1', 'ema')]);
  await flushMicrotasksAndPersist();

  // Verify persisted AsyncStorage blobs use lowercase `${brokerId.toLowerCase()}::${accountLogin}::${symbol}` keys.
  const persistedDrawings = JSON.parse(storage.data.get('rtx5-chart-drawing-records-v1') ?? '{}');
  const persistedIndicators = JSON.parse(storage.data.get('rtx5-chart-indicator-records-v1') ?? '{}');
  assert.deepEqual(Object.keys(persistedDrawings).sort(), [
    'brokera::1001::EURUSD',
    'brokera::2002::EURUSD',
    'brokerb::1001::EURUSD',
  ]);
  assert.deepEqual(Object.keys(persistedIndicators).sort(), [
    'brokera::1001::EURUSD',
    'brokera::2002::EURUSD',
    'brokerb::1001::EURUSD',
  ]);

  // Logout isolates guest UI without wiping saved authenticated tenant data on disk.
  store.getState().logout();
  assert.deepEqual(toPlain(store.getState().chartDrawingRecordsBySymbol), {});
  assert.deepEqual(toPlain(store.getState().chartDrawings), []);
  assert.deepEqual(toPlain(storeExports.getChartIndicatorRecordsForSymbol('EURUSD')), []);

  // Re-login to BrokerA / 1001 with uppercase brokerId -> restores ONLY BrokerA::1001 drawings & indicators.
  store.getState().login('1001', 'User A1', 'Server-A', TOKENS, 'BROKERA');
  assert.deepEqual(toPlain(store.getState().chartDrawingRecordsBySymbol.EURUSD?.map((d: any) => d.id)), ['d-a1']);
  assert.deepEqual(toPlain(store.getState().chartDrawings), ['Trend A1']);
  assert.deepEqual(
    toPlain(storeExports.getChartIndicatorRecordsForSymbol('EURUSD').map((i: any) => i.id)),
    ['i-a1'],
  );
});

test('cold-start migrates legacy unscoped drawing & indicator keys safely without leaking across accounts', async () => {
  const { storeExports, storage, flushMicrotasksAndPersist, waitForHydration } = createStoreSandbox({
    allowSessionRestore: true,
    initialStorage: {
      'rtx5-user-preferences-v2': {
        state: {
          isLoggedIn: true,
          brokerId: 'BrokerAlpha',
          chartSymbol: 'EURUSD',
          accountDetails: {
            id: '1001',
            name: 'Alpha User',
            server: 'Alpha-Live',
          },
        },
        version: 23,
      },
      'rtx5-chart-drawing-records-v1': {
        'eur/usd': [sampleDrawing('d-legacy', 'Legacy Trend')],
      },
      'rtx5-chart-indicator-records-v1': {
        EURUSD: [sampleIndicator('i-legacy', 'rsi')],
      },
    },
  });

  await waitForHydration();
  await flushMicrotasksAndPersist();

  const store = storeExports.useUserPreferences;
  assert.deepEqual(toPlain(store.getState().chartDrawingRecordsBySymbol.EURUSD?.map((d: any) => d.id)), [
    'd-legacy',
  ]);
  assert.deepEqual(
    toPlain(storeExports.getChartIndicatorRecordsForSymbol('EURUSD').map((i: any) => i.id)),
    ['i-legacy'],
  );

  // Confirm disk storage no longer has unscoped keys.
  const migratedDrawings = JSON.parse(storage.data.get('rtx5-chart-drawing-records-v1') ?? '{}');
  const migratedIndicators = JSON.parse(storage.data.get('rtx5-chart-indicator-records-v1') ?? '{}');
  assert.deepEqual(Object.keys(migratedDrawings), ['brokeralpha::1001::EURUSD']);
  assert.deepEqual(Object.keys(migratedIndicators), ['brokeralpha::1001::EURUSD']);

  // Switching to Account 2002 sees zero leaked legacy drawings or indicators.
  store.getState().login('2002', 'Second User', 'Alpha-Live', TOKENS, 'BrokerAlpha');
  assert.deepEqual(toPlain(store.getState().chartDrawingRecordsBySymbol), {});
  assert.deepEqual(toPlain(storeExports.getChartIndicatorRecordsForSymbol('EURUSD')), []);
});

test('cold-start fail-closed auth quarantines legacy unscoped keys into guest scope and prevents inheritance on later login', async () => {
  const { storeExports, storage, flushMicrotasksAndPersist, waitForHydration } = createStoreSandbox({
    allowSessionRestore: false,
    initialStorage: {
      'rtx5-user-preferences-v2': {
        state: {
          isLoggedIn: true,
          brokerId: 'BrokerAlpha',
          chartSymbol: 'EURUSD',
          chartDrawings: ['Stale Label'],
          accountDetails: {
            id: '1001',
            name: 'Expired User',
            server: 'Alpha-Live',
          },
        },
        version: 23,
      },
      'rtx5-chart-drawing-records-v1': {
        EURUSD: [sampleDrawing('d-unclaimed', 'Unclaimed Trend')],
      },
      'rtx5-chart-indicator-records-v1': {
        EURUSD: [sampleIndicator('i-unclaimed', 'cci')],
      },
    },
  });

  await waitForHydration();
  await flushMicrotasksAndPersist();

  const store = storeExports.useUserPreferences;
  assert.equal(store.getState().isLoggedIn, false);
  assert.deepEqual(
    toPlain(store.getState().chartDrawingRecordsBySymbol.EURUSD?.map((d: any) => d.id)),
    ['d-unclaimed'],
  );

  const migratedDrawings = JSON.parse(storage.data.get('rtx5-chart-drawing-records-v1') ?? '{}');
  const migratedIndicators = JSON.parse(storage.data.get('rtx5-chart-indicator-records-v1') ?? '{}');
  assert.deepEqual(Object.keys(migratedDrawings), ['__guest__::__guest__::EURUSD']);
  assert.deepEqual(Object.keys(migratedIndicators), ['__guest__::__guest__::EURUSD']);

  // Signing in later as a real account must NOT inherit quarantined guest drawings or indicators.
  store.getState().login('9999', 'Fresh Account', 'Beta-Live', TOKENS, 'BrokerBeta');
  assert.deepEqual(toPlain(store.getState().chartDrawingRecordsBySymbol), {});
  assert.deepEqual(toPlain(store.getState().chartDrawings), []);
  assert.deepEqual(toPlain(storeExports.getChartIndicatorRecordsForSymbol('EURUSD')), []);
});

test('normalizePersistedUserPreferencesState isolates multi-tenant drawings and clears stale labels when logged out', async () => {
  const { storeExports, waitForHydration } = createStoreSandbox();
  await waitForHydration();

  const normalized = storeExports.normalizePersistedUserPreferencesState(
    {
      isLoggedIn: true,
      brokerId: 'BrokerA',
      chartSymbol: 'EURUSD',
      chartDrawings: ['Secret Trendline'],
      accountDetails: { id: '1001', name: 'A', server: 'S' }, // missing credentials -> fails closed
      chartDrawingRecordsBySymbol: {
        'brokera::1001::EURUSD': [sampleDrawing('d-secret', 'Secret Trendline')],
      },
    },
    23,
  );

  assert.equal(normalized.isLoggedIn, false);
  assert.deepEqual(toPlain(normalized.chartDrawingRecordsBySymbol), {});
  assert.deepEqual(toPlain(normalized.chartDrawings), []);

  // Even without embedded chartDrawingRecordsBySymbol, a fail-closed snapshot must clear stale chartDrawings labels.
  const normalizedWithoutMap = storeExports.normalizePersistedUserPreferencesState(
    {
      isLoggedIn: true,
      brokerId: 'BrokerA',
      chartSymbol: 'EURUSD',
      chartDrawings: ['Secret Trendline'],
      accountDetails: { id: '1001', name: 'A', server: 'S' },
    },
    23,
  );
  assert.equal(normalizedWithoutMap.isLoggedIn, false);
  assert.deepEqual(toPlain(normalizedWithoutMap.chartDrawings), []);
});

test('pre-hydration edits and tenant switches preserve other tenants persisted drawings and indicators', async () => {
  const { storeExports, storage, flushMicrotasksAndPersist, waitForHydration } = createStoreSandbox({
    allowSessionRestore: true,
    initialStorage: {
      'rtx5-user-preferences-v2': {
        state: {
          isLoggedIn: true,
          brokerId: 'BrokerA',
          chartSymbol: 'EURUSD',
          accountDetails: { id: '1001', name: 'User A', server: 'Server-A' },
        },
        version: 23,
      },
      'rtx5-chart-drawing-records-v1': {
        'brokera::1001::EURUSD': [sampleDrawing('d-a-disk', 'Disk A')],
        'brokerb::2002::EURUSD': [sampleDrawing('d-b-disk', 'Disk B')],
      },
      'rtx5-chart-indicator-records-v1': {
        'brokera::1001::EURUSD': [sampleIndicator('i-a-disk', 'rsi')],
        'brokerb::2002::EURUSD': [sampleIndicator('i-b-disk', 'macd')],
      },
    },
  });

  const store = storeExports.useUserPreferences;
  // Trigger a pre-hydration write on Tenant A before async storage hydration settles.
  store.getState().login('1001', 'User A', 'Server-A', TOKENS, 'BrokerA');
  store.getState().setChartDrawingRecordsForSymbol('EURUSD', [sampleDrawing('d-a-live', 'Live A')]);
  storeExports.setChartIndicatorRecordsForSymbol('EURUSD', [sampleIndicator('i-a-live', 'ema')]);

  await waitForHydration();
  await flushMicrotasksAndPersist();

  // Tenant A keeps its live pre-hydration edit, while Tenant B's disk records survive intact.
  const diskDrawings = JSON.parse(storage.data.get('rtx5-chart-drawing-records-v1') ?? '{}');
  const diskIndicators = JSON.parse(storage.data.get('rtx5-chart-indicator-records-v1') ?? '{}');
  assert.deepEqual(diskDrawings['brokera::1001::EURUSD']?.map((d: any) => d.id), ['d-a-live']);
  assert.deepEqual(diskDrawings['brokerb::2002::EURUSD']?.map((d: any) => d.id), ['d-b-disk']);
  assert.deepEqual(diskIndicators['brokera::1001::EURUSD']?.map((i: any) => i.id), ['i-a-live']);
  assert.deepEqual(diskIndicators['brokerb::2002::EURUSD']?.map((i: any) => i.id), ['i-b-disk']);

  // Switching to Tenant B restores Disk B cleanly without leaking Tenant A.
  store.getState().login('2002', 'User B', 'Server-B', TOKENS, 'BrokerB');
  assert.deepEqual(toPlain(store.getState().chartDrawingRecordsBySymbol.EURUSD?.map((d: any) => d.id)), ['d-b-disk']);
  assert.deepEqual(toPlain(storeExports.getChartIndicatorRecordsForSymbol('EURUSD').map((i: any) => i.id)), ['i-b-disk']);
});
