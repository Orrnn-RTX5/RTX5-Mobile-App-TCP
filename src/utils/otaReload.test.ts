// =============================================================================
// FILE: src/utils/otaReload.test.ts
// PURPOSE: Behavioral tests for the shared single-flight OTA coordinators
//   (native reload coalescing, native check coalescing, lock release in
//   `.finally()`, and the Node-safe foreground guard) plus the original
//   `createOtaReloadCoordinator` backward-compatibility contract.
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  __resetSharedOtaCoordinatorsForTests,
  createOtaReloadCoordinator,
  isSharedOtaReloadInFlight,
  runSharedOtaCheck,
  runSharedOtaReload,
  waitForForegroundBeforeOtaReload,
} from './otaReload';

const deferred = <T,>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

test('createOtaReloadCoordinator coalesces concurrent reloads and releases after failure', async () => {
  let calls = 0;
  let shouldFail = true;
  const run = createOtaReloadCoordinator(async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    if (shouldFail) throw new Error('reload failed');
  });

  const first = run();
  const second = run();
  assert.equal(first, second, 'Concurrent calls must share the in-flight promise');
  await assert.rejects(first, /reload failed/);
  assert.equal(calls, 1);

  // Lock released in finally after failure: a retry runs the reload again.
  shouldFail = false;
  await run();
  assert.equal(calls, 2);
});

test('runSharedOtaReload coalesces reloads across OTA subsystems into one native call', async () => {
  __resetSharedOtaCoordinatorsForTests();
  try {
    const gate = deferred<void>();
    let firstCalls = 0;
    let secondCalls = 0;

    const fromLaunchHook = runSharedOtaReload(async () => {
      firstCalls += 1;
      await gate.promise;
    });
    const fromErrorBoundary = runSharedOtaReload(async () => {
      secondCalls += 1;
    });

    assert.equal(isSharedOtaReloadInFlight(), true);
    gate.resolve(undefined);
    await Promise.all([fromLaunchHook, fromErrorBoundary]);
    assert.equal(firstCalls, 1);
    assert.equal(secondCalls, 0, 'Second subsystem must join the in-flight reload, not redial native');
    assert.equal(isSharedOtaReloadInFlight(), false, 'Lock must release after completion');

    // After completion the next reload starts a fresh native call.
    await runSharedOtaReload(async () => {
      secondCalls += 1;
    });
    assert.equal(secondCalls, 1);
  } finally {
    __resetSharedOtaCoordinatorsForTests();
  }
});

test('runSharedOtaReload releases the lock after a native failure so retry can run', async () => {
  __resetSharedOtaCoordinatorsForTests();
  try {
    let calls = 0;
    await assert.rejects(
      runSharedOtaReload(async () => {
        calls += 1;
        throw new Error('native reload failed');
      }),
      /native reload failed/,
    );
    assert.equal(isSharedOtaReloadInFlight(), false);

    await runSharedOtaReload(async () => {
      calls += 1;
    });
    assert.equal(calls, 2, 'Retry after failure must invoke native reload again');
  } finally {
    __resetSharedOtaCoordinatorsForTests();
  }
});

test('runSharedOtaCheck coalesces concurrent native checks so no duplicate check is queued', async () => {
  __resetSharedOtaCoordinatorsForTests();
  try {
    const gate = deferred<{ isAvailable: boolean }>();
    let firstCalls = 0;
    let secondCalls = 0;

    const fromLaunchHook = runSharedOtaCheck(async () => {
      firstCalls += 1;
      return gate.promise;
    });
    const fromErrorBoundary = runSharedOtaCheck(async () => {
      secondCalls += 1;
      return { isAvailable: false };
    });

    gate.resolve({ isAvailable: true });
    const [a, b] = await Promise.all([fromLaunchHook, fromErrorBoundary]);
    assert.equal(firstCalls, 1);
    assert.equal(secondCalls, 0, 'Concurrent check from another subsystem must not queue a second native check');
    assert.deepEqual(a, { isAvailable: true });
    assert.deepEqual(b, { isAvailable: true }, 'Joining caller must receive the in-flight check result');

    // After the check settles, a later check runs natively again.
    const later = await runSharedOtaCheck(async () => {
      secondCalls += 1;
      return { isAvailable: false };
    });
    assert.equal(secondCalls, 1);
    assert.deepEqual(later, { isAvailable: false });
  } finally {
    __resetSharedOtaCoordinatorsForTests();
  }
});

test('runSharedOtaCheck releases the lock after a native check failure', async () => {
  __resetSharedOtaCoordinatorsForTests();
  try {
    let calls = 0;
    await assert.rejects(
      runSharedOtaCheck(async () => {
        calls += 1;
        throw new Error('check failed');
      }),
      /check failed/,
    );
    const ok = await runSharedOtaCheck(async () => {
      calls += 1;
      return 'ok' as const;
    });
    assert.equal(ok, 'ok');
    assert.equal(calls, 2);
  } finally {
    __resetSharedOtaCoordinatorsForTests();
  }
});

test('waitForForegroundBeforeOtaReload resolves immediately when active or when AppState is unavailable', async () => {
  await waitForForegroundBeforeOtaReload({ getAppState: () => 'active' });
  // Pure-Node safety: null/undefined AppState returns cleanly.
  await waitForForegroundBeforeOtaReload({ getAppState: () => null });
  await waitForForegroundBeforeOtaReload({ getAppState: () => undefined });
  // No injected getter in Node: lazy react-native load fails safely.
  await waitForForegroundBeforeOtaReload({ pollMs: 5, maxWaitMs: 10 });
});

test('waitForForegroundBeforeOtaReload polls until active and then resolves', async () => {
  let reads = 0;
  await waitForForegroundBeforeOtaReload({
    pollMs: 5,
    maxWaitMs: 500,
    getAppState: () => {
      reads += 1;
      return reads <= 2 ? 'background' : 'active';
    },
  });
  assert.ok(reads >= 3, 'Guard must keep polling while not active');
});

test('waitForForegroundBeforeOtaReload throws the exact retryable message after the wait budget', async () => {
  await assert.rejects(
    () =>
      waitForForegroundBeforeOtaReload({
        pollMs: 5,
        maxWaitMs: 20,
        getAppState: () => 'background',
      }),
    (err: unknown) =>
      err instanceof Error &&
      err.message ===
        'OTA reload skipped while the app is not in the foreground. Please reopen the app and try again.',
  );
});

test('__resetSharedOtaCoordinatorsForTests clears in-flight shared state', async () => {
  __resetSharedOtaCoordinatorsForTests();
  const gate = deferred<void>();
  const pending = runSharedOtaReload(async () => {
    await gate.promise;
  });
  assert.equal(isSharedOtaReloadInFlight(), true);
  __resetSharedOtaCoordinatorsForTests();
  assert.equal(isSharedOtaReloadInFlight(), false);
  gate.resolve(undefined);
  await pending;
  __resetSharedOtaCoordinatorsForTests();
});
