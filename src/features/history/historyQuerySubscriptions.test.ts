// =============================================================================
// FILE: historyQuerySubscriptions.test.ts
//
// What this test file protects:
// That the History tab does no data work while it is hidden or the app is in the background, but
// shows the latest data at once when the user opens it.
//
// How it checks: it reads the History screen source, finds the four data hook calls (closed
// positions, deals, orders, account summary) and runs them with fake hooks to see which "enabled"
// and "subscribed" options they get. It also runs a real TanStack Query client (the data cache
// library) to prove that an unsubscribed screen does no work when the cache changes. Last, it
// loads the real account and order hook files with fake libraries to check they pass the
// "subscribed" option through.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { QueryClient, QueryObserver } from '@tanstack/react-query';

// Read the History screen and collect the text of every call to the four data hooks.
const historySource = readFileSync(resolve(process.cwd(), 'src/features/history/HistoryScreen.tsx'), 'utf8');
const hookNames = ['usePositionHistoryQuery', 'useAccountDealsQuery', 'useOrdersByLoginQuery', 'useAccountSummary'];
const tree = ts.createSourceFile('HistoryScreen.tsx', historySource, ts.ScriptTarget.ES2020, true, ts.ScriptKind.TSX);
const calls: string[] = [];

const visit = (node: ts.Node) => {
  if (ts.isCallExpression(node) && hookNames.includes(node.expression.getText(tree))) calls.push(node.getText(tree));
  ts.forEachChild(node, visit);
};

visit(tree);

// Cut out the lines that decide when History listens and loads.
const activitySource = historySource.slice(historySource.indexOf('  const appForeground ='), historySource.indexOf('  // Cached data shows instantly'));

// For every mix of "tab visible", "app in foreground", "delay passed", active History sub-tab, and
// live WebSocket account metric health: all four hooks listen only when visible and in the
// foreground, orders strictly enable only on Orders / Deals & Orders tabs, and accountSummary
// pauses 5 s REST polling whenever live WS account metrics are healthy.
test('all four history observers subscribe on visible focus, gate orders to order tabs, and pause summary polling when live WS metrics are healthy', () => {
  assert.equal(calls.length, 4);
  for (const tab of ['Positions', 'Deals', 'Orders', 'Deals & Orders'] as const) {
    const ordersExpectedActive = tab === 'Orders' || tab === 'Deals & Orders';
    for (const liveAccountMetricsHealthy of [false, true]) {
      for (const focused of [true, false]) for (const foreground of [true, false]) for (const ready of [true, false]) {
        const observed: Record<string, { enabled: boolean; subscribed: boolean; refetchInterval?: unknown }> = {};
        const context: Record<string, unknown> = {
          isScreenFocused: focused,
          tab,
          liveAccountMetricsHealthy,
          useAppForeground: () => foreground,
          useDeferredActiveFlag: (active: boolean) => active && ready,
          accountLogin: 42, accountLoginString: '42', positionHistoryRange: {},
        };

        // Fake hooks that record the options given to each named query hook.
        for (const hook of hookNames) {
          context[hook] = (first: unknown, second?: unknown) => {
            observed[hook] = (second ?? first) as any;
          };
        }
        runInNewContext(activitySource + '\n' + calls.map(call => `${call};`).join('\n'), context);
        assert.equal(Object.keys(observed).length, 4);
        const expectedSubscribed = focused && foreground;
        const expectedBaseEnabled = focused && foreground && ready;
        for (const hook of hookNames) {
          assert.equal(observed[hook].subscribed, expectedSubscribed, `${hook} subscribed`);
          assert.equal(
            observed[hook].enabled,
            hook === 'useOrdersByLoginQuery' ? expectedBaseEnabled && ordersExpectedActive : expectedBaseEnabled,
            `${hook} enabled on tab=${tab}`,
          );
        }
        assert.equal(
          observed.useAccountSummary.refetchInterval,
          liveAccountMetricsHealthy ? false : undefined,
          'accountSummary pauses REST polling when live WS metrics are healthy',
        );
      }
    }
  }
});

// Turning loading off is not enough: a listening screen is still told about every cache change.
// Once it stops listening, 100 cache changes cause no work at all, and when it listens again it
// reads the newest data straight away.
test('unsubscribed history observer does no work for 100 shared-cache changes and adopts the latest rows on focus', () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
  const queryKey = ['history', 'broker-a/account-1'];
  client.setQueryData(queryKey, [1]);
  let computations = 0;
  const options = {
    queryKey,
    enabled: false,
    select: (rows: number[]) => { computations++; return rows.reduce((sum, value) => sum + value, 0); },
  };

  const observer = new QueryObserver(client, options);
  let notifications = 0;
  const unsubscribe = observer.subscribe(() => { notifications++; });

  // While still listening, a cache change does notify the screen (this is why History must stop
  // listening when hidden).
  client.setQueryData(queryKey, [2]);
  assert.ok(notifications > 0, 'enabled=false alone still notifies the retained screen');
  unsubscribe();
  const before = computations;
  const beforeNotifications = notifications;

  // After unsubscribing: 100 changes, and no extra calculations or notifications.
  for (let i = 0; i < 100; i++) client.setQueryData(queryKey, [i]);
  assert.equal(computations, before);
  assert.equal(notifications, beforeNotifications);

  // Reading again (like the first redraw when the tab opens) gives the newest value, 99.
  const latest = observer.getOptimisticResult(client.defaultQueryOptions(options));
  assert.equal(latest.data, 99, 'first focused render reads the current cache, not the old detached snapshot');
  assert.equal(computations, before + 1);
  observer.destroy();
  client.clear();
});

// The account summary and order hooks pass the "subscribed" option on unchanged, keep loading off
// when asked, and do not poll on a timer.
test('account and order query hooks forward explicit subscription control without changing other consumers', () => {
  for (const [file, hooks] of [
    ['account', ['useAccountSummary']], ['orders', ['useOrdersByLoginQuery', 'useAccountOrdersQuery']],
  ] as const) {
    const source = readFileSync(resolve(process.cwd(), `src/query/${file}.ts`), 'utf8');
    const exports: Record<string, (...args: any[]) => any> = {};
    const stubs = new Proxy({}, { get: () => () => {} });

    // Run the hook file with fake versions of the query library and the session helpers, so each
    // hook just returns the options it would use.
    runInNewContext(ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }).outputText, {
      exports,
      require: (name: string) => name === '@tanstack/react-query'
        ? { useQuery: (options: unknown) => options, useQueryClient: () => ({}) }
        : name === './authenticatedQueryScope'
          ? { useActiveBrokerQuerySession: () => ({}), getSessionQueryCacheNamespace: () => 'scope' }
          : stubs,
    });

    for (const hook of hooks) for (const subscribed of [true, false, undefined]) {
      const options = hook === 'useAccountOrdersQuery'
        ? exports[hook]({ enabled: false, subscribed })
        : exports[hook](42, { enabled: false, subscribed });

      assert.equal(options.subscribed, subscribed);
      assert.equal(options.enabled, false);
      assert.equal(options.refetchInterval, false);
    }
  }
});
