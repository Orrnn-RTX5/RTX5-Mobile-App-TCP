/**
 * Source-contract tests for the Fix #6 socket churn guards in
 * BrokerRealtimeService.ts:
 *  - reconnect-driven history invalidations are throttled to one per 15 s
 *    (real trade events bypass), and socket teardown no longer resets the
 *    cooldown clocks that make the throttle work;
 *  - `credentials_updated` forced reconnects are deduped/cooled down;
 *  - the stale-owner heartbeat teardown reschedules a reconnect while the
 *    session identity is still active.
 * Behaviour of the underlying backoff maths is covered in
 * reconnectBackoff.test.ts; history-scope behaviour in
 * BrokerRealtimeService.historyScope.test.ts.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const source = () =>
  readFileSync(resolve(process.cwd(), 'src/api/ws/BrokerRealtimeService.ts'), 'utf8');

test('reconnect-driven history invalidation is throttled to 15 s and trade events bypass it', () => {
  const brokerSource = source();

  assert.match(brokerSource, /RECONNECT_HISTORY_INVALIDATION_COOLDOWN_MS = 15_000/);
  assert.match(brokerSource, /invalidateLifecycleQueryRoots\(identity, 'all', 'reconnect'\)/);

  // The drop happens at schedule time for a fresh reconnect-only batch.
  assert.match(
    brokerSource,
    /source === 'reconnect' && !wasPending[\s\S]*now - this\.lastReconnectHistoryInvalidationAt < RECONNECT_HISTORY_INVALIDATION_COOLDOWN_MS[\s\S]*return;/,
  );

  // A trade-sourced wish upgrades the batch (bypasses the cooldown).
  assert.match(
    brokerSource,
    /\} else if \(source === 'trade'\) \{\s*this\.historyInvalidationFromReconnect = false;/,
  );

  // The arm delay also waits out the reconnect cooldown for reconnect batches.
  assert.match(
    brokerSource,
    /this\.historyInvalidationFromReconnect\s*\? this\.lastReconnectHistoryInvalidationAt \+ RECONNECT_HISTORY_INVALIDATION_COOLDOWN_MS - now/,
  );

  // Serving a reconnect batch stamps the reconnect clock.
  assert.match(
    brokerSource,
    /if \(servedFromReconnect\) \{\s*this\.lastReconnectHistoryInvalidationAt = this\.lastHistoryInvalidationAt;/,
  );
});

test('socket teardown no longer resets the history cooldown clocks', () => {
  const brokerSource = source();
  // clearHistoryQueryInvalidation runs on every close/teardown; resetting
  // lastHistoryInvalidationAt there defeated both cooldowns under flapping.
  assert.doesNotMatch(brokerSource, /this\.lastHistoryInvalidationAt = 0;/);
  assert.match(
    brokerSource,
    /deliberately KEEP the last-reload timestamps/,
  );
});

test('credential-driven reconnects are deduped for unchanged stamps and cooled down in bursts', () => {
  const brokerSource = source();

  assert.match(brokerSource, /CREDENTIAL_CYCLE_COOLDOWN_MS = 3_000/);
  assert.match(brokerSource, /captureActiveBrokerSessionOwnerStamp\(\)/);
  assert.match(brokerSource, /socketLiveForStamp/);
  assert.match(
    brokerSource,
    /sameOwnerStamp\(this\.activeOwnerStamp, ownerStamp\)/,
  );
  assert.match(
    brokerSource,
    /now - this\.lastCredentialCycleAt < CREDENTIAL_CYCLE_COOLDOWN_MS/,
  );
});

test('stale-owner heartbeat teardown reschedules a reconnect for the still-active session', () => {
  const brokerSource = source();

  assert.match(
    brokerSource,
    /!this\.activeOwnerStamp \|\|\s*!isActiveBrokerSessionOwnerStampCurrent\(this\.activeOwnerStamp\)\s*\) \{\s*this\.teardownSocket\(\);[\s\S]*this\.scheduleReconnect\(identity\);/,
  );
  // ...but only when a reconnect is wanted, unsuspended, and nothing is opening.
  assert.match(
    brokerSource,
    /this\.shouldReconnect &&\s*!this\.isSuspended &&\s*!this\.isOpening &&\s*!this\.ws/,
  );
});

test('reconnect-only positions and account/order invalidations are throttled to 15 s while trade events and session switches bypass', () => {
  const brokerSource = source();

  assert.match(brokerSource, /RECONNECT_POSITIONS_RECONCILE_COOLDOWN_MS = 15_000/);
  assert.match(brokerSource, /RECONNECT_LIFECYCLE_NON_HISTORY_COOLDOWN_MS = 15_000/);
  assert.match(brokerSource, /this\.schedulePositionsReconciliation\(identity, 'reconnect'\)/);
  assert.match(brokerSource, /this\.scheduleLifecycleNonHistoryInvalidation\(identity, historySource\)/);

  // Socket/token rotation on the same session must NOT reset positions reconcile clocks.
  assert.match(
    brokerSource,
    /if \(identityChanged\) \{\s*this\.lastPositionsReconcileAt = 0;\s*this\.lastReconnectPositionsReconcileAt = 0;\s*\}/,
  );

  // Bare reconnect positions reloads drop within the 15 s cooldown.
  assert.match(
    brokerSource,
    /source === 'reconnect' &&\s*this\.lastReconnectPositionsReconcileAt > 0 &&\s*now - this\.lastReconnectPositionsReconcileAt < RECONNECT_POSITIONS_RECONCILE_COOLDOWN_MS/,
  );

  // Bare reconnect non-history invalidations drop within 15 s, and teardown keeps clocks.
  assert.match(
    brokerSource,
    /source === 'reconnect' &&\s*!wasPending &&\s*this\.lastReconnectLifecycleNonHistoryAt > 0 &&\s*now - this\.lastReconnectLifecycleNonHistoryAt < RECONNECT_LIFECYCLE_NON_HISTORY_COOLDOWN_MS/,
  );
  assert.match(
    brokerSource,
    /Deliberately keep lastLifecycleNonHistoryAt \/ lastReconnectLifecycleNonHistoryAt/,
  );
});
