import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALWAYS_ALLOWED_PREWARM_GATE,
  createRetainedRoutePrewarmGateStore,
} from './retainedRoutePrewarmContext';

test('ordinary routes outside the startup provider may always build their body', () => {
  let notified = 0;
  const unsubscribe = ALWAYS_ALLOWED_PREWARM_GATE.subscribe(() => { notified += 1; });
  assert.equal(ALWAYS_ALLOWED_PREWARM_GATE.isAllowed(), true);
  unsubscribe();
  assert.equal(notified, 0);
});

test('the prewarm gate store starts closed and notifies only real changes', () => {
  const store = createRetainedRoutePrewarmGateStore();
  const seen: boolean[] = [];
  const unsubscribe = store.gate.subscribe(() => seen.push(store.gate.isAllowed()));

  assert.equal(store.gate.isAllowed(), false);
  store.setAllowed(false);
  assert.deepEqual(seen, [], 'an unchanged value must not wake any retained screen');

  store.setAllowed(true);
  store.setAllowed(true);
  assert.deepEqual(seen, [true]);

  // The authentication dialog opening closes the gate again.
  store.setAllowed(false);
  assert.deepEqual(seen, [true, false]);

  unsubscribe();
  store.setAllowed(true);
  assert.deepEqual(seen, [true, false], 'an unsubscribed screen receives nothing');
  assert.equal(store.gate.isAllowed(), true);
});

test('a built body keeps reading "allowed" after the gate closes', () => {
  // Mirrors useRetainedRouteContentReady's snapshot: once a body is built its
  // snapshot stays true, so a later gate flip is not a change for that screen.
  const store = createRetainedRoutePrewarmGateStore(true);
  const builtBody = { current: false };
  const readSnapshot = () => builtBody.current || store.gate.isAllowed();
  const snapshots: boolean[] = [];
  store.gate.subscribe(() => snapshots.push(readSnapshot()));

  assert.equal(readSnapshot(), true);
  builtBody.current = true;
  store.setAllowed(false);
  store.setAllowed(true);
  assert.deepEqual(snapshots, [true, true]);

  const unbuiltBody = { current: false };
  const readUnbuiltSnapshot = () => unbuiltBody.current || store.gate.isAllowed();
  store.setAllowed(false);
  assert.equal(readUnbuiltSnapshot(), false, 'a body that is not built yet still yields to authentication');
});
