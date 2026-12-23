import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getAlertExtendedMetadata,
  getAlertMetadataStorageKey,
  hydrateAlertMetadataScope,
  resetPriceAlertMetadataStoreForTests,
  setAlertExtendedMetadata,
  setPriceAlertMetadataStorageForTests,
  usePriceAlertMetadataStore,
  type AlertParityStorageAdapter,
} from './priceAlertMetadataStore';
import { normalizeAlertExtendedMetadata } from '../features/chart/PriceAlertsScreen/alertParityModel';
import { __resetMemoryPressureForTests, dispatchMemoryPressureTrim } from '../utils/memoryPressure';

test('memoryWarning and background eviction flush pending coalesced writes BEFORE evicting inactive namespaces', async () => {
  for (const reason of ['memoryWarning', 'background'] as const) {
    __resetMemoryPressureForTests();
    resetPriceAlertMetadataStoreForTests();

    const persisted = new Map<string, string>();
    const storage: AlertParityStorageAdapter = {
      getItem: async (k) => persisted.get(k) ?? null,
      setItem: async (k, v) => {
        persisted.set(k, v);
      },
      removeItem: async (k) => {
        persisted.delete(k);
      },
    };
    setPriceAlertMetadataStorageForTests(storage);

    try {
      const nsInactive = `brokerA:1001:${reason}`;
      const nsActive = `brokerB:2002:${reason}`;

      // Queue an edit in nsInactive (pending microtask/debounce write has NOT fired yet)
      setAlertExtendedMetadata(
        nsInactive,
        77,
        normalizeAlertExtendedMetadata({ source: 'ask', action: 'notification', sound: 'chime' }),
      );
      // Switch lastAccessedNamespace to nsActive so nsInactive is treated as inactive on trim.
      setAlertExtendedMetadata(
        nsActive,
        88,
        normalizeAlertExtendedMetadata({ source: 'bid', action: 'alert' }),
      );

      // Immediately trigger memory pressure BEFORE the microtask/debounce flushes!
      dispatchMemoryPressureTrim(reason);

      // Inactive namespace is evicted from RAM immediately,
      assert.equal(usePriceAlertMetadataStore.getState().buckets[nsInactive], undefined);
      assert.ok(usePriceAlertMetadataStore.getState().buckets[nsActive]);

      // Persistence is deferred off the synchronous trim turn (setTimeout 0),
      // so wait a macrotask for the deferred flush, then let its chain settle.
      await new Promise((resolve) => setTimeout(resolve, 0));
      await Promise.resolve();
      await Promise.resolve();
      assert.ok(
        persisted.has(getAlertMetadataStorageKey(nsInactive)),
        `${reason} must flush pending writes for inactive namespace before eviction`,
      );
      assert.ok(
        persisted.has(getAlertMetadataStorageKey(nsActive)),
        `${reason} must also flush pending writes for active namespace`,
      );

      // Revisiting nsInactive re-hydrates the flushed edit with zero data loss!
      await hydrateAlertMetadataScope(nsInactive);
      const restored = getAlertExtendedMetadata(nsInactive, 77);
      assert.equal(restored?.source, 'ask');
      assert.equal(restored?.action, 'notification');
      assert.equal(restored?.sound, 'chime');
    } finally {
      setPriceAlertMetadataStorageForTests(null);
      resetPriceAlertMetadataStoreForTests();
      __resetMemoryPressureForTests();
    }
  }
});
