import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import {
  setTimedFetchBackgroundSuspended,
  setTimedFetchOtaReloadQuiesced,
} from '../utils/apiLatency';
import * as retryPolicy from './retryPolicy';
import {
  __resetDevicePerformanceTierForTests,
  getMemoryBudgetScale,
  hasObservedMemoryPressure,
  reportObservedTotalDeviceRamBytes,
} from '../utils/devicePerformanceTier';
import { __resetMemoryPressureForTests, dispatchMemoryPressureTrim } from '../utils/memoryPressure';

function transpileAndLoad(relativePath: string, requireMap: Record<string, unknown>) {
  const source = readFileSync(resolve(process.cwd(), relativePath), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exportsObj: Record<string, unknown> = {};
  const moduleObj = { exports: exportsObj };
  runInNewContext(transpiled, {
    exports: exportsObj,
    module: moduleObj,
    console,
    setTimeout,
    clearTimeout,
    Date,
    require: (specifier: string) => {
      if (Object.prototype.hasOwnProperty.call(requireMap, specifier)) {
        return requireMap[specifier];
      }
      throw new Error(`Unexpected import in ${relativePath}: ${specifier}`);
    },
  });
  return moduleObj.exports as Record<string, any>;
}

test('shouldRetryAccounts, shouldRetryBrokerConfig, and shouldRetryDemoStatus block retries on abort, background suspend, OTA quiesce, and stale sessions', () => {
  class AccountsApiError extends Error {
    constructor(public statusCode: number, message: string) {
      super(message);
    }
  }
  class BrokerConfigError extends Error {
    constructor(public statusCode: number, message: string) {
      super(message);
    }
  }
  class BrokerDirectoryContractError extends Error {}
  class OrrnnDemoApiError extends Error {
    constructor(public statusCode: number, message: string) {
      super(message);
    }
  }

  let burstActive = false;
  let accountFetchCalls = 0;
  let cachedAccount: unknown = undefined;

  const accountsMod = transpileAndLoad('src/query/accounts.ts', {
    '@tanstack/react-query': {
      useQuery: (opts: unknown) => opts,
      useQueryClient: () => ({ getQueryData: () => cachedAccount }),
    },
    '../api/accounts': {
      AccountsApiError,
      getAccountById: async () => {
        accountFetchCalls += 1;
        return { login: 1001, balance: 5000 };
      },
    },
    '../api/orders/marketOrderInFlight': {
      hasPendingMarketOrders: () => false,
      isMarketOrderBurstActive: () => burstActive,
    },
    '../state/positionsMutationBarrier': {
      hasProtectedPositionsMutation: () => false,
    },
    './authenticatedQueryScope': {
      useActiveBrokerQuerySession: () => ({ cacheNamespace: 'ns-1' }),
      getSessionQueryCacheNamespace: () => 'ns-1',
      runSessionBoundQuery: (_ns: string, fn: () => Promise<unknown>) => fn(),
    },
    './retryPolicy': retryPolicy,
  });

  const brokerMod = transpileAndLoad('src/query/broker.ts', {
    '@tanstack/react-query': { useQuery: (opts: unknown) => opts },
    '../hooks/useAppForeground': { useAppForeground: () => true },
    '../api/broker': {
      BrokerConfigError,
      BrokerDirectoryContractError,
      getBrokerConfig: async () => ({ broker_id: 'b1' }),
      getBrokerDirectory: async () => ({ selectableServers: [] }),
    },
    '../state/providers/AppProviders': { appQueryClient: { prefetchQuery: async () => undefined } },
    './authenticatedQueryScope': {
      useActiveBrokerQuerySession: () => ({ cacheNamespace: 'ns-1' }),
      getSessionQueryCacheNamespace: () => 'ns-1',
      runSessionBoundQuery: (_ns: string, fn: () => Promise<unknown>) => fn(),
    },
    './retryPolicy': retryPolicy,
    '../utils/brokerTime': { syncBrokerTimezoneFromConfig: () => null },
  });

  const publicDemoMod = transpileAndLoad('src/query/publicDemo.ts', {
    '@tanstack/react-query': { useQuery: (opts: unknown) => opts, useMutation: (opts: unknown) => opts },
    '../api/publicDemo': {
      OrrnnDemoApiError,
      getOrrnnDemoStatus: async () => ({}),
      getOrrnnDemoGroups: async () => ({}),
      createOrrnnDemoAccount: async () => ({}),
    },
    './retryPolicy': retryPolicy,
  });

  const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
  const staleErr = Object.assign(new Error('Stale session'), { name: 'StaleBrokerSessionError' });

  try {
    setTimedFetchBackgroundSuspended(false);
    setTimedFetchOtaReloadQuiesced(false);

    for (const [label, fn, transientErr, permanent4xxErr] of [
      ['shouldRetryAccounts', accountsMod.shouldRetryAccounts, new AccountsApiError(503, 'down'), new AccountsApiError(404, 'missing')],
      ['shouldRetryBrokerConfig', brokerMod.shouldRetryBrokerConfig, new BrokerConfigError(503, 'down'), new BrokerConfigError(422, 'bad')],
      ['shouldRetryDemoStatus', publicDemoMod.shouldRetryDemoStatus, new OrrnnDemoApiError(503, 'down'), new OrrnnDemoApiError(400, 'bad')],
    ] as const) {
      assert.equal(fn(0, transientErr), true, `${label} should retry 503 on attempt 0`);
      assert.equal(fn(1, transientErr), true, `${label} should retry 503 on attempt 1`);
      assert.equal(fn(2, transientErr), false, `${label} must cap at 2 retries`);
      assert.equal(fn(0, permanent4xxErr), false, `${label} must not retry permanent 4xx`);
      assert.equal(fn(0, abortErr), false, `${label} must not retry AbortError`);
      assert.equal(fn(0, staleErr), false, `${label} must not retry StaleBrokerSessionError`);

      setTimedFetchBackgroundSuspended(true);
      assert.equal(fn(0, transientErr), false, `${label} must not retry while background-suspended`);
      setTimedFetchBackgroundSuspended(false);

      setTimedFetchOtaReloadQuiesced(true);
      assert.equal(fn(0, transientErr), false, `${label} must not retry while OTA-quiesced`);
      setTimedFetchOtaReloadQuiesced(false);
    }

    assert.equal(brokerMod.shouldRetryBrokerConfig(0, new BrokerDirectoryContractError('bad schema')), false);

    // Burst deferral on useAccountDetails: defers when cached & burst active, runs immediately on cold load or after burst ends.
    const opts = accountsMod.useAccountDetails(1001, true);
    burstActive = true;
    cachedAccount = { login: 1001, balance: 4200 };
    return Promise.resolve(opts.queryFn()).then(async (deferredResult) => {
      assert.deepEqual(deferredResult, { login: 1001, balance: 4200 });
      assert.equal(accountFetchCalls, 0, 'Cached useAccountDetails must defer during active market-order burst');

      // Cold load (cachedAccount === undefined) runs even if burst active.
      cachedAccount = undefined;
      await opts.queryFn();
      assert.equal(accountFetchCalls, 1, 'Cold useAccountDetails load must run immediately');

      // After burst ends, cached refresh executes immediately.
      burstActive = false;
      cachedAccount = { login: 1001, balance: 4200 };
      await opts.queryFn();
      assert.equal(accountFetchCalls, 2, 'Post-burst useAccountDetails refresh must execute immediately');
    });
  } finally {
    setTimedFetchBackgroundSuspended(false);
    setTimedFetchOtaReloadQuiesced(false);
  }
});

test('usePositionsQuery and useAccountSummary defer cached background polls during market-order bursts without blocking cold loads or post-burst refreshes', async () => {
  let burstActive = true;
  let posCalls = 0;
  let summaryCalls = 0;
  let cachedPositions: unknown = [{ ticket: 1 }];
  let cachedSummary: unknown = { balance: 1000 };

  const positionsMod = transpileAndLoad('src/query/positions.ts', {
    react: { useCallback: <T,>(fn: T) => fn },
    '@tanstack/react-query': {
      useQuery: (opts: unknown) => opts,
      useMutation: (opts: unknown) => opts,
      useQueryClient: () => ({ getQueryData: () => cachedPositions }),
    },
    '../api/positions': {
      positionsApi: {
        getPositions: async () => {
          posCalls += 1;
          return [{ ticket: 2 }];
        },
      },
    },
    '../api/orders/marketOrderInFlight': {
      hasPendingMarketOrders: () => false,
      isMarketOrderBurstActive: () => burstActive,
    },
    '../state/positionsMutationBarrier': {
      hasProtectedPositionsMutation: () => false,
    },
    './authenticatedQueryScope': {
      useActiveBrokerQuerySession: () => ({ cacheNamespace: 'ns-1' }),
      getSessionQueryCacheNamespace: () => 'ns-1',
      runSessionBoundQuery: (_ns: string, fn: () => Promise<unknown>) => fn(),
      invalidateSessionQueryRoots: async () => undefined,
    },
  });

  const accountMod = transpileAndLoad('src/query/account.ts', {
    '@tanstack/react-query': {
      useQuery: (opts: unknown) => opts,
      useQueryClient: () => ({ getQueryData: () => cachedSummary }),
    },
    '../api/account': {
      getAccountSummaryWithMetrics: async () => {
        summaryCalls += 1;
        return { balance: 1200 };
      },
    },
    '../api/orders/marketOrderInFlight': {
      hasPendingMarketOrders: () => false,
      isMarketOrderBurstActive: () => burstActive,
    },
    '../state/positionsMutationBarrier': {
      hasProtectedPositionsMutation: () => false,
    },
    './authenticatedQueryScope': {
      useActiveBrokerQuerySession: () => ({ cacheNamespace: 'ns-1' }),
      getSessionQueryCacheNamespace: () => 'ns-1',
      runSessionBoundQuery: (_ns: string, fn: () => Promise<unknown>) => fn(),
    },
  });

  const posOpts = positionsMod.usePositionsQuery(1001);
  const sumOpts = accountMod.useAccountSummary('1001');

  // Cached queries defer during burst.
  assert.deepEqual(await posOpts.queryFn(), [{ ticket: 1 }]);
  assert.equal(posCalls, 0);
  assert.deepEqual(await sumOpts.queryFn(), { balance: 1000 });
  assert.equal(summaryCalls, 0);

  // Cold loads always run even during burst.
  cachedPositions = undefined;
  cachedSummary = undefined;
  await posOpts.queryFn();
  await sumOpts.queryFn();
  assert.equal(posCalls, 1);
  assert.equal(summaryCalls, 1);

  // Post-burst refreshes run immediately even with cached values.
  burstActive = false;
  cachedPositions = [{ ticket: 1 }];
  cachedSummary = { balance: 1000 };
  await posOpts.queryFn();
  await sumOpts.queryFn();
  assert.equal(posCalls, 2);
  assert.equal(summaryCalls, 2);
});

test('computeDynamicQueryGcTime halves once on memoryWarning without double-halving after getMemoryBudgetScale latches', () => {
  __resetMemoryPressureForTests();
  __resetDevicePerformanceTierForTests(false);
  try {
    // 8 GiB device -> base scale = 1.0
    reportObservedTotalDeviceRamBytes(8 * 1024 * 1024 * 1024);

    // Extract computeDynamicQueryGcTime from AppProviders.tsx source in a minimal VM.
    const source = readFileSync(resolve(process.cwd(), 'src/state/providers/AppProviders.tsx'), 'utf8');
    const fnStart = source.indexOf('export function computeDynamicQueryGcTime(');
    const fnEnd = source.indexOf('\n}', fnStart) + 2;
    assert.ok(fnStart > 0 && fnEnd > fnStart);
    const fnBody = ts.transpileModule(
      source.slice(fnStart, fnEnd).replace(/^export\s+/, ''),
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    ).outputText;

    const computeIos = runInNewContext(`${fnBody}\n;computeDynamicQueryGcTime;`, {
      Platform: { OS: 'ios' },
      observedMemoryWarningForGc: false,
      getMemoryBudgetScale,
      hasObservedMemoryPressure,
    }) as (afterMemoryWarning?: boolean) => number;

    // Normal 8 GiB iOS: 120_000 * 1.0 = 120_000ms.
    assert.equal(computeIos(false), 120_000);
    // Pre-latch memoryWarning call (before devicePerformanceTier observes it): halved ONCE -> 60_000ms.
    assert.equal(computeIos(true), 60_000);

    // Once OS memoryWarning latches in devicePerformanceTier, getMemoryBudgetScale() is 0.5:
    // computeDynamicQueryGcTime(true) MUST stay 60_000ms (NEVER double-halved to 30_000ms!).
    dispatchMemoryPressureTrim('memoryWarning');
    assert.equal(hasObservedMemoryPressure(), true);
    assert.equal(getMemoryBudgetScale(), 0.5);
    assert.equal(computeIos(true), 60_000, 'gcTime must NOT be double-halved once getMemoryBudgetScale already includes memoryWarning');
    assert.equal(computeIos(false), 60_000);
  } finally {
    __resetDevicePerformanceTierForTests(null);
    __resetMemoryPressureForTests();
  }
});
