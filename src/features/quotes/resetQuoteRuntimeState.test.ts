// =============================================================================
// FILE: resetQuoteRuntimeState.test.ts
//
// What this test file protects:
// That resetting the live prices (for example at logout or account switch) really empties every
// in-memory price store and stops pending timers, and that prices are never saved to the phone's
// storage.
//
// How it checks: it reads the live price store, the shared websocket hooks file and the reset
// coordinator as text and checks that the expected clear calls are there.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// The reset clears stored prices, the "last price" memory, listeners, pending notifications and
// the notify timer. Keys include the session, and nothing is kept in phone storage. The
// single-symbol store is cleared too, and the coordinator calls both resets.
test('quote runtime reset clears session-scoped memory state and pending timers', () => {
  const snapshotsSource = readSource('src/features/quotes/useLiveQuotes.ts');
  const symbolSource = readSource('src/query/websocket.ts');
  const coordinatorSource = readSource('src/features/quotes/resetQuoteRuntimeState.ts');

  assert.match(snapshotsSource, /export const resetLiveQuoteSnapshotRuntimeState/);
  assert.match(snapshotsSource, /snapshotsBySymbol\.clear\(\)/);
  assert.match(snapshotsSource, /quoteSnapshotContinuity\.clear\(\)/);
  assert.match(snapshotsSource, /listenersBySymbol\.clear\(\)/);
  assert.match(snapshotsSource, /pendingNotifySymbols\.clear\(\)/);
  assert.match(snapshotsSource, /clearTimeout\(notifyTimer\)/);
  assert.match(snapshotsSource, /captureActiveBrokerSessionOwnerStamp\(\)/);
  assert.match(snapshotsSource, /owner\.cacheNamespace/);
  assert.match(snapshotsSource, /owner\.credentialGeneration/);
  assert.match(snapshotsSource, /owner\.credentialIdentity/);
  assert.match(snapshotsSource, /const scopeQuoteSnapshotKey = \(symbolKey: string\): string =>/);
  assert.doesNotMatch(
    snapshotsSource,
    /AsyncStorage|cachedVolumeBySymbol|QUOTE_VOLUME_CACHE_STORAGE_KEY|volumeCachePersistTimer|loadVolumeCache/,
  );

  assert.match(symbolSource, /export const resetLiveSymbolQuoteRuntimeState/);
  assert.match(symbolSource, /pendingLiveSymbolTicks\.clear\(\)/);
  assert.match(symbolSource, /restQuoteFallbackEntries\.clear\(\)/);

  assert.match(coordinatorSource, /resetLiveSymbolQuoteRuntimeState\(\)/);
  assert.match(coordinatorSource, /resetLiveQuoteSnapshotRuntimeState\(\)/);
});
