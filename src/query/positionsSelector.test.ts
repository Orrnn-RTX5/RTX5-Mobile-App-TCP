// ============================================================================
// FILE: src/query/positionsSelector.test.ts
// PURPOSE: Unit test verifying that `usePositionsQuery` in `src/query/positions.ts`
//          uses a stable module-level `select` callback (`selectPositionItems`)
//          so `QueryObserver` reuses its mapped `PositionItem[]` array across
//          100 parent re-renders and only re-maps when the underlying cache
//          data actually changes.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { QueryClient, QueryObserver } from '@tanstack/react-query';

test('position query retains its selected rows on unrelated renders and remaps changed data', () => {
  // Read and transpile `src/query/positions.ts` into a sandboxed VM context.
  const source = readFileSync(resolve(process.cwd(), 'src/query/positions.ts'), 'utf8');
  const exports: Record<string, any> = {};
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, {
    exports,
    require: (name: string) => {
      if (name === 'react') return { useCallback: (callback: unknown) => callback };
      if (name === '@tanstack/react-query') return { useQuery: (options: unknown) => options };
      if (name === '../api/positions') return { positionsApi: {} };
      if (name === './authenticatedQueryScope') return {
        useActiveBrokerQuerySession: () => ({ cacheNamespace: 'session-a' }),
        getSessionQueryCacheNamespace: () => 'session-a',
      };

      throw new Error(`Unexpected dependency: ${name}`);
    },
  });

  const queryClient = new QueryClient();
  const firstOptions = exports.usePositionsQuery(10001, { enabled: false });

  // Count how many times `row.ticket` is accessed by `mapPositionToItem`.
  let mappedRows = 0;
  const row = {
    get ticket() { mappedRows += 1; return 101; },
    symbol: 'EURUSD.pro', side: 'buy', volume: 1, price_open: 1, price_current: 2,
    profit: 10, swap: -1, commission: -2, time_create: 1_700_000_000, price_sl: 0, price_tp: 0,
  };

  queryClient.setQueryData(firstOptions.queryKey, [row]);
  const observer = new QueryObserver(queryClient, firstOptions);
  try {
    // Verify net P/L (`10 + (-1) + (-2) = 7`) on initial selection.
    const first = observer.getCurrentResult().data as any[];
    assert.equal(first[0].pnl, 7);
    const initialMappedRows = mappedRows;

    // Simulate 100 parent re-renders calling `usePositionsQuery(10001, { enabled: false })`.
    for (let render = 0; render < 100; render += 1) {
      observer.setOptions(exports.usePositionsQuery(10001, { enabled: false }));
      assert.strictEqual(observer.getCurrentResult().data, first);
    }

    assert.equal(mappedRows, initialMappedRows, 'stable query data must not be mapped again on parent renders');

    // Update the underlying cached profit to 20 and verify the selector remaps to net P/L `17`.
    queryClient.setQueryData(firstOptions.queryKey, [{ ...row, profit: 20 }]);
    observer.setOptions(exports.usePositionsQuery(10001, { enabled: false }));
    const changed = observer.getCurrentResult().data as any[];
    assert.notStrictEqual(changed, first);
    assert.equal(changed[0].pnl, 17);
  } finally {
    observer.destroy();
    queryClient.clear();
  }
});
