// =============================================================================
// FILE: src/features/settings/shakeToReport/shakeReportPreferences.test.ts
//
// WHAT THIS FILE TESTS (in simple words):
//   The shake-to-report disable persistence (AsyncStorage round-trip with a
//   fake storage) and the route-exclusion rule that keeps shakes from
//   hijacking order-entry / close / modify tickets.
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isShakeReportExcludedRoute,
  loadShakeReportDisabled,
  saveShakeReportDisabled,
  SHAKE_TO_REPORT_DISABLED_KEY,
  type ShakeReportStorage,
} from './shakeReportPreferences';

function fakeStorage(initial: Record<string, string> = {}): ShakeReportStorage & { map: Map<string, string> } {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    getItem: async (key: string) => map.get(key) ?? null,
    setItem: async (key: string, value: string) => { map.set(key, value); },
  };
}

test('shake-to-report disabled choice persists and reloads', async () => {
  const storage = fakeStorage();
  assert.equal(await loadShakeReportDisabled(storage), false);

  await saveShakeReportDisabled(true, storage);
  assert.equal(storage.map.get(SHAKE_TO_REPORT_DISABLED_KEY), 'true');
  assert.equal(await loadShakeReportDisabled(storage), true);

  await saveShakeReportDisabled(false, storage);
  assert.equal(await loadShakeReportDisabled(storage), false);
});

test('storage failures fail open (shake prompt stays enabled)', async () => {
  const broken: ShakeReportStorage = {
    getItem: async () => { throw new Error('storage unavailable'); },
    setItem: async () => { throw new Error('storage unavailable'); },
  };
  assert.equal(await loadShakeReportDisabled(broken), false);
  await saveShakeReportDisabled(true, broken);
});

test('order-entry and close/modify routes are excluded from shake prompts', () => {
  assert.equal(isShakeReportExcludedRoute('/trade/order-ticket'), true);
  assert.equal(isShakeReportExcludedRoute('/trade/order-ticket/symbol'), true);
  assert.equal(isShakeReportExcludedRoute('/trade/close-position'), true);
  assert.equal(isShakeReportExcludedRoute('/trade/modify-position'), true);
  assert.equal(isShakeReportExcludedRoute('/settings/contact-developer'), true);

  assert.equal(isShakeReportExcludedRoute('/trade'), false);
  assert.equal(isShakeReportExcludedRoute('/(tabs)/trade'), false);
  assert.equal(isShakeReportExcludedRoute('/chart'), false);
  assert.equal(isShakeReportExcludedRoute(''), false);
  assert.equal(isShakeReportExcludedRoute(null), false);
  assert.equal(isShakeReportExcludedRoute(undefined), false);
});
