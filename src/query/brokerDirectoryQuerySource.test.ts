// ============================================================================
// FILE: src/query/brokerDirectoryQuerySource.test.ts
// PURPOSE: Source-contract test verifying that `useBrokerDirectory` and
//          `useBrokerServers` in `src/query/broker.ts` share the exact same
//          versioned query key (`getBrokerDirectoryQueryKey()` with version 5)
//          so pre-warmed broker directory data is reused across screens.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Read `src/query/broker.ts` source text for static contract inspection.
const source = readFileSync(
  resolve(process.cwd(), 'src/query/broker.ts'),
  'utf8',
);

test('broker directory hooks share the post-handoff versioned cache key', () => {
  // Ensure the query version constant is pinned at 5.
  assert.match(source, /BROKER_DIRECTORY_QUERY_VERSION = 5/);

  // Ensure `getBrokerDirectoryQueryKey` combines `BROKER_SERVERS_KEY` and `BROKER_DIRECTORY_QUERY_VERSION`.
  assert.match(
    source,
    /const getBrokerDirectoryQueryKey = \(\) => \[[\s\S]*BROKER_SERVERS_KEY,[\s\S]*BROKER_DIRECTORY_QUERY_VERSION/,
  );

  // Ensure `useBrokerDirectory` uses `getBrokerDirectoryQueryKey()`.
  assert.match(
    source,
    /export function useBrokerDirectory[\s\S]*?queryKey: getBrokerDirectoryQueryKey\(\)/,
  );

  // Ensure `useBrokerServers` also uses `getBrokerDirectoryQueryKey()`.
  assert.match(
    source,
    /export function useBrokerServers[\s\S]*?queryKey: getBrokerDirectoryQueryKey\(\)/,
  );
});
