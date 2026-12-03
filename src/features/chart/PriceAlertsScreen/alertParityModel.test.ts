// =============================================================================
// FILE: alertParityModel.test.ts
//
// Unit tests for Price Alerts desktop parity:
//   - Option tables (Source, Action, Sound, Max Iterations, Filter Tabs)
//   - Parsers/validators (timeout, future expiration/target time, max iterations)
//   - Strict quote source resolution (`last` never falls back to `bid`)
//   - Condition & trigger evaluation (cooldown, expiration, max iterations, re-arm)
//   - Session-scoped metadata store, client-local Time alerts, pruning, & dispatch
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import type { PriceAlert } from '../../../api/alerts';
import {
  ALERT_ACTION_OPTIONS,
  ALERT_MAX_ITERATION_OPTIONS,
  ALERT_SOUND_OPTIONS,
  ALERT_SOURCE_OPTIONS,
  DEFAULT_ALERT_EXTENDED_METADATA,
  evaluateAlertCondition,
  evaluateAlertTrigger,
  mergeAlertWithParityState,
  normalizeAlertExtendedMetadata,
  parseExpirationTimestamp,
  parseMaxIterations,
  parseTimeoutSeconds,
  resolveQuotePriceForSource,
} from './alertParityModel';
import {
  ALERT_SOUND_DATA_URIS,
  dispatchAlertTriggerAction,
} from './alertActionDispatch';
import {
  createClientTimeAlert,
  deleteAlertMetadata,
  getAlertExtendedMetadata,
  hydrateAlertMetadataScope,
  pruneServerAlertMetadata,
  rearmAlertState,
  recordAlertEvaluationUpdates,
  resetPriceAlertMetadataStoreForTests,
  setAlertExtendedMetadata,
  setPriceAlertMetadataStorageForTests,
  toggleAlertEnabledState,
  usePriceAlertMetadataStore,
  type AlertParityStorageAdapter,
} from '../../../state/priceAlertMetadataStore';

const sampleAlert = (overrides: Partial<PriceAlert> = {}): PriceAlert => ({
  id: 101,
  symbol: 'EURUSD',
  condition: 'above',
  price: 1.1,
  message: 'Breakout',
  triggered: false,
  created_at: 1_790_000_000,
  ...overrides,
});

test('parity option tables expose exact sources, actions, sounds, and max iterations', () => {
  assert.deepEqual(ALERT_SOURCE_OPTIONS.map((o) => o.value), ['bid', 'ask', 'last', 'time']);
  assert.deepEqual(ALERT_ACTION_OPTIONS.map((o) => o.value), ['sound', 'notification', 'alert']);
  assert.deepEqual(ALERT_SOUND_OPTIONS.map((o) => o.value), ['alert', 'chime', 'ok', 'timeout']);
  assert.deepEqual(
    ALERT_MAX_ITERATION_OPTIONS.map((o) => o.value),
    ['1', '2', '3', '5', '10', '50', '100', '0'],
  );
  assert.equal(DEFAULT_ALERT_EXTENDED_METADATA.timeoutSec, 10);
});

test('parsers validate timeout, future expiration, and max iterations', () => {
  assert.equal(parseTimeoutSeconds(''), 10);
  assert.equal(parseTimeoutSeconds(undefined), 10);
  assert.equal(parseTimeoutSeconds('0'), 0);
  assert.equal(parseTimeoutSeconds('45'), 45);
  assert.equal(parseTimeoutSeconds('-1'), null);
  assert.equal(parseTimeoutSeconds('1.5'), null);
  assert.equal(parseTimeoutSeconds('abc'), null);

  const nowMs = Date.UTC(2026, 11, 1, 12, 0, 0);
  assert.equal(parseExpirationTimestamp('', nowMs), null);
  assert.equal(parseExpirationTimestamp(null, nowMs), null);
  assert.equal(parseExpirationTimestamp(nowMs + 60_000, nowMs), nowMs + 60_000);
  assert.equal(parseExpirationTimestamp('2026-12-01T13:00:00Z', nowMs), Date.UTC(2026, 11, 1, 13, 0, 0));
  assert.equal(parseExpirationTimestamp(nowMs - 1, nowMs), undefined);
  assert.equal(parseExpirationTimestamp('2020-01-01T00:00:00Z', nowMs), undefined);
  assert.equal(parseExpirationTimestamp('not-a-date', nowMs), undefined);

  assert.equal(parseMaxIterations('0'), null);
  assert.equal(parseMaxIterations(0), null);
  assert.equal(parseMaxIterations('Unlimited'), null);
  assert.equal(parseMaxIterations('5'), 5);
  assert.equal(parseMaxIterations('-2'), undefined);
  assert.equal(parseMaxIterations('oops'), undefined);

  const normalized = normalizeAlertExtendedMetadata({
    source: 'ASK',
    action: 'invalid-action',
    sound: 'chime',
    timeoutSec: -5,
    maxIterations: 0,
  });
  assert.equal(normalized.source, 'ask');
  assert.equal(normalized.action, 'sound');
  assert.equal(normalized.sound, 'chime');
  assert.equal(normalized.timeoutSec, 10);
  assert.equal(normalized.maxIterations, null);
});

test('resolveQuotePriceForSource enforces strict last price with zero bid fallback', () => {
  assert.equal(resolveQuotePriceForSource({ bid: 1.1, ask: 1.1002 }, 'bid'), 1.1);
  assert.equal(resolveQuotePriceForSource({ bid: 1.1, ask: 1.1002 }, 'ask'), 1.1002);
  assert.equal(resolveQuotePriceForSource({ bid: 1.1, ask: 1.1002 }, 'last'), null);
  assert.equal(resolveQuotePriceForSource({ bid: 1.1, ask: 1.1002, last: 0 }, 'last'), null);
  assert.equal(resolveQuotePriceForSource({ bid: 1.1, ask: 1.1002, last: Number.NaN }, 'last'), null);
  assert.equal(resolveQuotePriceForSource({ bid: 1.1, ask: 1.1002, last: 1.1001 }, 'last'), 1.1001);
});

test('evaluateAlertCondition handles above, below, and cross transitions', () => {
  assert.equal(evaluateAlertCondition('above', 1.1, 1.1), true);
  assert.equal(evaluateAlertCondition('above', 1.1, 1.09), false);
  assert.equal(evaluateAlertCondition('below', 1.1, 1.1), true);
  assert.equal(evaluateAlertCondition('below', 1.1, 1.11), false);

  assert.equal(evaluateAlertCondition('cross', 1.1, 1.1, undefined), true);
  assert.equal(evaluateAlertCondition('cross', 1.1, 1.12, undefined), false);
  assert.equal(evaluateAlertCondition('cross', 1.1, 1.11, 1.09), true);
  assert.equal(evaluateAlertCondition('cross', 1.1, 1.09, 1.11), true);
  assert.equal(evaluateAlertCondition('cross', 1.1, 1.12, 1.11), false);
});

test('evaluateAlertTrigger enforces cooldown, maxIterations, expiration, disabled state, and time alerts', () => {
  const alert = sampleAlert({ condition: 'above', price: 1.1 });
  const meta = normalizeAlertExtendedMetadata({
    source: 'bid',
    action: 'alert',
    timeoutSec: 10,
    maxIterations: 2,
    expiresAt: 200_000,
  });

  // Disabled blocks trigger
  const disabledResult = evaluateAlertTrigger({
    alert,
    metadata: meta,
    runtime: { disabled: true },
    quote: { bid: 1.12, ask: 1.1202 },
    nowMs: 100_000,
  });
  assert.equal(disabledResult.triggered, false);
  if (!disabledResult.triggered) assert.equal(disabledResult.reason, 'disabled');

  // First hit -> iteration 1 of 2, not completed yet
  const firstHit = evaluateAlertTrigger({
    alert,
    metadata: meta,
    quote: { bid: 1.11, ask: 1.1102 },
    nowMs: 100_000,
  });
  assert.equal(firstHit.triggered, true);
  if (firstHit.triggered) {
    assert.equal(firstHit.iterationCount, 1);
    assert.equal(firstHit.completed, false);
  }

  // Within 10s cooldown -> blocked
  const cooldownHit = evaluateAlertTrigger({
    alert,
    metadata: meta,
    runtime: { override: firstHit.triggered ? firstHit.nextOverride : undefined },
    quote: { bid: 1.12, ask: 1.1202 },
    nowMs: 105_000,
  });
  assert.equal(cooldownHit.triggered, false);
  if (!cooldownHit.triggered) assert.equal(cooldownHit.reason, 'cooldown');

  // After cooldown -> iteration 2 of 2 -> completed
  const secondHit = evaluateAlertTrigger({
    alert,
    metadata: meta,
    runtime: { override: firstHit.triggered ? firstHit.nextOverride : undefined },
    quote: { bid: 1.13, ask: 1.1302 },
    nowMs: 110_000,
  });
  assert.equal(secondHit.triggered, true);
  if (secondHit.triggered) {
    assert.equal(secondHit.iterationCount, 2);
    assert.equal(secondHit.completed, true);
  }

  // Expired alert -> marked expired
  const expiredHit = evaluateAlertTrigger({
    alert,
    metadata: meta,
    quote: { bid: 1.15, ask: 1.1502 },
    nowMs: 200_000,
  });
  assert.equal(expiredHit.triggered, false);
  assert.equal(expiredHit.expired, true);

  // Client-only Time alert
  const timeMeta = normalizeAlertExtendedMetadata({
    source: 'time',
    action: 'notification',
    maxIterations: 1,
    targetTimeMs: 150_000,
  });
  const beforeTime = evaluateAlertTrigger({
    alert: { id: -1, symbol: '', condition: 'above', price: 0, triggered: false, targetTimeMs: 150_000 },
    metadata: timeMeta,
    nowMs: 149_999,
  });
  assert.equal(beforeTime.triggered, false);

  const atTime = evaluateAlertTrigger({
    alert: { id: -1, symbol: '', condition: 'above', price: 0, triggered: false, targetTimeMs: 150_000 },
    metadata: timeMeta,
    nowMs: 150_000,
  });
  assert.equal(atTime.triggered, true);
  if (atTime.triggered) assert.equal(atTime.completed, true);
});

test('priceAlertMetadataStore isolates namespaces, manages time alerts, re-arms, and prunes stale server IDs', async () => {
  resetPriceAlertMetadataStoreForTests();
  const backingMap = new Map<string, string>();
  const mockStorage: AlertParityStorageAdapter = {
    getItem: async (k) => backingMap.get(k) ?? null,
    setItem: async (k, v) => { backingMap.set(k, v); },
    removeItem: async (k) => { backingMap.delete(k); },
  };
  setPriceAlertMetadataStorageForTests(mockStorage);

  const nsA = 'brokerA:1001:e1:n1';
  const nsB = 'brokerB:2002:e1:n1';
  await hydrateAlertMetadataScope(nsA);

  setAlertExtendedMetadata(nsA, 11, normalizeAlertExtendedMetadata({ source: 'ask', action: 'alert' }));
  setAlertExtendedMetadata(nsA, 99, normalizeAlertExtendedMetadata({ source: 'last' }));

  const timeAlert = createClientTimeAlert(nsA, {
    symbol: 'GBPUSD',
    message: 'London open',
    targetTimeMs: 1_800_000_000_000,
    metadata: normalizeAlertExtendedMetadata({ source: 'time', action: 'sound', sound: 'chime' }),
    nowMs: 1_790_000_000_000,
  });
  assert.equal(timeAlert.id, -1);
  assert.equal(getAlertExtendedMetadata(nsB, 11), undefined);

  // Prune server ID 99 (no longer active on server), preserve 11 and negative timeAlert -1
  pruneServerAlertMetadata(nsA, [11]);
  assert.ok(getAlertExtendedMetadata(nsA, 11));
  assert.equal(getAlertExtendedMetadata(nsA, 99), undefined);
  assert.equal(usePriceAlertMetadataStore.getState().buckets[nsA].timeAlerts.length, 1);

  // Toggle disable / re-enable & re-arm
  assert.equal(toggleAlertEnabledState(nsA, 11), false);
  assert.equal(usePriceAlertMetadataStore.getState().buckets[nsA].disabledIds.includes(11), true);
  assert.equal(toggleAlertEnabledState(nsA, 11), true);
  assert.equal(usePriceAlertMetadataStore.getState().buckets[nsA].disabledIds.includes(11), false);

  recordAlertEvaluationUpdates(nsA, {
    triggered: [{
      id: -1,
      completed: true,
      nextOverride: {
        triggeredAt: 1_800_000_000_000,
        lastTriggeredAt: 1_800_000_000_000,
        triggerPrice: 0,
        iterationCount: 1,
        completed: true,
      },
    }],
  });
  assert.equal(usePriceAlertMetadataStore.getState().buckets[nsA].timeAlerts[0].triggered, true);

  rearmAlertState(nsA, -1);
  assert.equal(usePriceAlertMetadataStore.getState().buckets[nsA].timeAlerts[0].triggered, false);
  assert.equal(usePriceAlertMetadataStore.getState().buckets[nsA].triggeredOverrides[-1], undefined);

  // Verify persistence hydration into a fresh store
  await Promise.resolve();
  resetPriceAlertMetadataStoreForTests();
  await hydrateAlertMetadataScope(nsA);
  assert.equal(getAlertExtendedMetadata(nsA, 11)?.source, 'ask');
  assert.equal(usePriceAlertMetadataStore.getState().buckets[nsA].timeAlerts.length, 1);

  deleteAlertMetadata(nsA, -1);
  assert.equal(usePriceAlertMetadataStore.getState().buckets[nsA].timeAlerts.length, 0);

  setPriceAlertMetadataStorageForTests(null);
  resetPriceAlertMetadataStoreForTests();
});

test('dispatchAlertTriggerAction handles sound, notification, and in-app alert banner cleanly', () => {
  const baseAlert = mergeAlertWithParityState(
    sampleAlert({ id: 5, symbol: 'EURUSD', condition: 'above', price: 1.12345, message: 'Target' }),
    normalizeAlertExtendedMetadata({ source: 'bid', action: 'sound', sound: 'chime' }),
    { disabledIds: [], expiredIds: [], triggeredOverrides: {} },
  );

  let hapticCalls = 0;
  let audioPlayedUri = '';
  dispatchAlertTriggerAction(baseAlert, {
    loadHaptics: () => ({
      ImpactFeedbackStyle: { Medium: 'MEDIUM' },
      impactAsync: async () => { hapticCalls += 1; },
    }),
    createAudio: (uri) => ({
      play: () => { audioPlayedUri = uri; },
    }),
  });
  assert.equal(hapticCalls, 1);
  assert.equal(audioPlayedUri, ALERT_SOUND_DATA_URIS.chime);

  let scheduledTitle = '';
  dispatchAlertTriggerAction({ ...baseAlert, action: 'notification' }, {
    loadNotifications: () => ({
      scheduleNotificationAsync: async (req) => { scheduledTitle = req.content.title; },
    }),
  });
  assert.match(scheduledTitle, /EURUSD/);

  let bannerBody = '';
  dispatchAlertTriggerAction({ ...baseAlert, action: 'alert' }, {
    onInAppAlert: (banner) => { bannerBody = banner.body; },
  });
  assert.match(bannerBody, /EURUSD above 1\.12345/);
});

test('R2 regression: repeating alerts with timeoutSec=0 enforce >=1s minimum cooldown against runaway triggers', () => {
  const repeatPriceMeta = normalizeAlertExtendedMetadata({
    source: 'bid',
    action: 'alert',
    timeoutSec: 0,
    maxIterations: 3,
  });
  const hit1 = evaluateAlertTrigger({
    alert: sampleAlert({ id: 201, condition: 'above', price: 1.1 }),
    metadata: repeatPriceMeta,
    quote: { bid: 1.12, ask: 1.1202 },
    nowMs: 50_000,
  });
  assert.equal(hit1.triggered, true);
  if (!hit1.triggered) return;
  assert.equal(hit1.completed, false);

  // Even with timeoutSec=0, sub-second re-evaluation must block on minimum 1s cooldown
  const subSecond = evaluateAlertTrigger({
    alert: sampleAlert({ id: 201, condition: 'above', price: 1.1 }),
    metadata: repeatPriceMeta,
    runtime: { override: hit1.nextOverride },
    quote: { bid: 1.12, ask: 1.1202 },
    nowMs: 50_500,
  });
  assert.equal(subSecond.triggered, false);
  if (!subSecond.triggered) assert.equal(subSecond.reason, 'cooldown');

  // After >=1s elapsed, iteration 2 can trigger normally
  const afterOneSecond = evaluateAlertTrigger({
    alert: sampleAlert({ id: 201, condition: 'above', price: 1.1 }),
    metadata: repeatPriceMeta,
    runtime: { override: hit1.nextOverride },
    quote: { bid: 1.12, ask: 1.1202 },
    nowMs: 51_000,
  });
  assert.equal(afterOneSecond.triggered, true);
  if (afterOneSecond.triggered) assert.equal(afterOneSecond.iterationCount, 2);

  // Unlimited Time alert with timeoutSec=0 also enforces 1s cooldown
  const unlimitedTimeMeta = normalizeAlertExtendedMetadata({
    source: 'time',
    action: 'sound',
    timeoutSec: 0,
    maxIterations: 0,
    targetTimeMs: 40_000,
  });
  const timeHit1 = evaluateAlertTrigger({
    alert: { id: -5, symbol: '', condition: 'above', price: 0, triggered: false, targetTimeMs: 40_000 },
    metadata: unlimitedTimeMeta,
    nowMs: 60_000,
  });
  assert.equal(timeHit1.triggered, true);
  if (!timeHit1.triggered) return;
  const timeSpinCheck = evaluateAlertTrigger({
    alert: { id: -5, symbol: '', condition: 'above', price: 0, triggered: false, targetTimeMs: 40_000 },
    metadata: unlimitedTimeMeta,
    runtime: { override: timeHit1.nextOverride },
    nowMs: 60_250,
  });
  assert.equal(timeSpinCheck.triggered, false);
  if (!timeSpinCheck.triggered) assert.equal(timeSpinCheck.reason, 'cooldown');
});

test('R2 regression: pre-hydration prune and no-op updateBucket never wipe persisted metadata or time alerts', async () => {
  resetPriceAlertMetadataStoreForTests();
  const backingMap = new Map<string, string>();
  let setCalls = 0;
  const mockStorage: AlertParityStorageAdapter = {
    getItem: async (k) => backingMap.get(k) ?? null,
    setItem: async (k, v) => {
      setCalls += 1;
      backingMap.set(k, v);
    },
    removeItem: async (k) => { backingMap.delete(k); },
  };
  setPriceAlertMetadataStorageForTests(mockStorage);

  const ns = 'brokerX:9001:e1:n1';
  await hydrateAlertMetadataScope(ns);
  setAlertExtendedMetadata(ns, 42, normalizeAlertExtendedMetadata({ source: 'ask', action: 'notification' }));
  const createdTime = createClientTimeAlert(ns, {
    symbol: 'EURUSD',
    message: 'Session open',
    targetTimeMs: 1_900_000_000_000,
    metadata: normalizeAlertExtendedMetadata({ source: 'time', action: 'sound', sound: 'ok' }),
  });
  await Promise.resolve();
  assert.equal(backingMap.size, 1);

  // Reset in-memory store to simulate fresh app launch BEFORE hydration completes
  resetPriceAlertMetadataStoreForTests();
  const setCallsBeforePrune = setCalls;

  // Calling prune pre-hydration must be a complete no-op and must NOT write empty bucket to disk
  pruneServerAlertMetadata(ns, []);
  await Promise.resolve();
  assert.equal(setCalls, setCallsBeforePrune, 'pre-hydration prune must never write to storage');

  // Calling recordAlertEvaluationUpdates with empty updates must also be a no-op
  recordAlertEvaluationUpdates(ns, {});
  assert.equal(setCalls, setCallsBeforePrune, 'empty updateBucket must never write to storage');

  // Now hydrate: previously saved metadata (id 42) and local Time alert MUST survive intact
  await hydrateAlertMetadataScope(ns);
  assert.equal(getAlertExtendedMetadata(ns, 42)?.source, 'ask');
  assert.equal(usePriceAlertMetadataStore.getState().buckets[ns].timeAlerts.length, 1);
  assert.equal(usePriceAlertMetadataStore.getState().buckets[ns].timeAlerts[0].id, createdTime.id);

  // Post-hydration no-op prune (server ID 42 still live) must not write disk unnecessarily
  const setCallsAfterHydrate = setCalls;
  pruneServerAlertMetadata(ns, [42]);
  assert.equal(setCalls, setCallsAfterHydrate);

  // Post-hydration real prune removes server ID 42 while preserving local Time alert
  pruneServerAlertMetadata(ns, []);
  assert.equal(getAlertExtendedMetadata(ns, 42), undefined);
  assert.equal(usePriceAlertMetadataStore.getState().buckets[ns].timeAlerts.length, 1);

  setPriceAlertMetadataStorageForTests(null);
  resetPriceAlertMetadataStoreForTests();
});
