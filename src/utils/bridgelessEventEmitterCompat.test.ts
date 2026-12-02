import assert from 'node:assert/strict';
import test from 'node:test';

import { installBridgelessEventEmitterCompat } from './bridgelessEventEmitterCompat';

test('installBridgelessEventEmitterCompat registers a safe RCTEventEmitter callable module in RN 0.88+ Bridgeless mode', () => {
  const registered = new Map<string, () => { receiveEvent: (...args: unknown[]) => void; receiveTouches: (...args: unknown[]) => void }>();
  const mockGlobal = {
    RN$Bridgeless: true,
    RN$registerCallableModule: (name: string, factory: () => { receiveEvent: (...args: unknown[]) => void; receiveTouches: (...args: unknown[]) => void }) => {
      registered.set(name, factory);
    },
  };

  assert.equal(installBridgelessEventEmitterCompat(mockGlobal as never), true);
  assert.equal(registered.has('RCTEventEmitter'), true);

  const emitter = registered.get('RCTEventEmitter')?.();
  assert.equal(typeof emitter?.receiveEvent, 'function');
  assert.equal(typeof emitter?.receiveTouches, 'function');
  assert.doesNotThrow(() => emitter?.receiveEvent(12, 'topInsetsChange', { insets: { top: 47 } }));
  assert.doesNotThrow(() => emitter?.receiveTouches('topTouchStart', [], []));

  // Idempotent on subsequent invocations.
  assert.equal(installBridgelessEventEmitterCompat(mockGlobal as never), false);
  assert.equal(registered.size, 1);
});

test('installBridgelessEventEmitterCompat is a safe no-op outside Bridgeless mode or when registration throws', () => {
  const nonBridgeless = {
    RN$Bridgeless: false,
    RN$registerCallableModule: () => {
      throw new Error('should not be called');
    },
  };
  assert.equal(installBridgelessEventEmitterCompat(nonBridgeless as never), false);

  const throwingBridgeless = {
    RN$Bridgeless: true,
    RN$registerCallableModule: () => {
      throw new Error('already frozen');
    },
  };
  assert.equal(installBridgelessEventEmitterCompat(throwingBridgeless as never), false);
});
