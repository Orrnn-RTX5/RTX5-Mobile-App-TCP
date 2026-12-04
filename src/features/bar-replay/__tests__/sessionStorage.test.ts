import test from 'node:test';
import assert from 'node:assert/strict';
import {
  __setReplaySessionStorageForTests,
  buildReplaySessionStorageKey,
  clearReplaySession,
  loadReplaySession,
  saveReplaySession,
  type ReplayKeyValueStorage,
} from '../sessionStorage';

function createMemoryStorage(): { storage: ReplayKeyValueStorage; map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: async (k) => map.get(k) ?? null,
      setItem: async (k, v) => {
        map.set(k, v);
      },
      removeItem: async (k) => {
        map.delete(k);
      },
    },
  };
}

test('sessionStorage persists schema v1 scoped per brokerId+accountLogin and purges corrupted entries', async () => {
  const { storage, map } = createMemoryStorage();
  __setReplaySessionStorageForTests(storage);

  try {
    const saved = await saveReplaySession(
      {
        symbol: 'XAUUSD',
        timeframe: 'M15',
        cursorSec: 1_765_000_000,
        status: 'paused',
        speed: 3,
        updateInterval: 'M5',
        autoSelectInterval: false,
      },
      'brokerA:200034',
    );
    assert.ok(saved !== null);
    assert.equal(saved.version, 1);

    // Isolated per account scope
    const loadedOther = await loadReplaySession({ accountScopeKey: 'brokerA:999999' });
    assert.equal(loadedOther, null);

    const loaded = await loadReplaySession({ accountScopeKey: 'brokerA:200034' });
    assert.ok(loaded !== null);
    assert.equal(loaded.symbol, 'XAUUSD');
    assert.equal(loaded.timeframe, 'M15');
    assert.equal(loaded.cursorSec, 1_765_000_000);
    assert.equal(loaded.speed, 3);
    assert.equal(loaded.updateInterval, 'M5');
    assert.equal(loaded.autoSelectInterval, false);

    // Corrupted JSON is auto-purged
    const key = buildReplaySessionStorageKey('brokerA:200034');
    map.set(key, '{bad json');
    const afterCorrupt = await loadReplaySession({ accountScopeKey: 'brokerA:200034' });
    assert.equal(afterCorrupt, null);
    assert.equal(map.has(key), false);

    // Unavailable symbol is auto-purged
    await saveReplaySession(
      {
        symbol: 'EURUSD',
        timeframe: 'H1',
        cursorSec: 1_765_000_000,
        status: 'ready',
        speed: 0.25,
        updateInterval: 'auto',
        autoSelectInterval: true,
      },
      'brokerB:1001',
    );
    const unavailable = await loadReplaySession({
      accountScopeKey: 'brokerB:1001',
      isSymbolAvailable: () => false,
    });
    assert.equal(unavailable, null);
    assert.equal(map.has(buildReplaySessionStorageKey('brokerB:1001')), false);

    await clearReplaySession('brokerA:200034');
  } finally {
    __setReplaySessionStorageForTests(null);
  }
});
