// =============================================================================
// FILE: src/services/foregroundSessionRecovery.test.ts
//
// WHAT THIS FILE DOES:
//   Unit tests for `createForegroundSessionRecovery` in
//   `foregroundSessionRecovery.ts`. Uses controllable fake timers, foreground
//   state, session identity, and validation callbacks to verify that:
//     1. An offline validation failure retains recovery demand and schedules a
//        retry, while an immediate network-reconnect `request()` cancels the
//        timer, validates, resumes sockets, and refreshes data once.
//     2. Consecutive failures back off exponentially (`1s, 2s, 4s, 8s, 16s`)
//        and cap at `30s` until validation succeeds.
//     3. Concurrent `request()` calls share a single in-flight validation.
//     4. A late validation completion is fenced and ignored if the app went to
//        the background, switched accounts, logged out, or disposed the helper.
//     5. `suspend()` cancels pending retry timers and resets the failure count
//        so the next foreground entry starts fresh; `dispose()` permanently
//        stops all work.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/foregroundSessionRecovery.test.ts
// =============================================================================

// Import strict assertion helpers, Node's test runner, and the recovery factory under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createForegroundSessionRecovery } from './foregroundSessionRecovery';

// Helper: flushes 12 microtask ticks so chained promises inside `request()` settle deterministically.
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

// Helper: builds an isolated `createForegroundSessionRecovery` harness with controllable fakes and call logging.
function setup() {
  let foreground = true;
  let identity: string | undefined = 'account-A';
  let validation: () => Promise<string | null> = async () => 'token';
  const timers = new Map<number, { callback: () => void; delay: number }>();
  const calls: string[] = [];
  let sequence = 0;
  const recovery = createForegroundSessionRecovery({
    captureIdentity: () => identity,
    isCurrent: (owner) => owner === identity,
    isForeground: () => foreground,
    validate: () => { calls.push('validate'); return validation(); },
    resume: () => { calls.push('resume'); },
    refresh: async (owner) => { calls.push(`refresh:${owner}`); },
    onError: () => { calls.push('error'); },
    schedule: (callback, delay) => { const id = ++sequence; timers.set(id, { callback, delay }); return id as unknown as ReturnType<typeof setTimeout>; },
    cancel: (id) => { timers.delete(id as unknown as number); },
  });

  // Return the recovery instance, recorded `calls`, scheduled `timers`, and mutator helpers.
  return {
    recovery, calls, timers,
    foreground: (value: boolean) => { foreground = value; },
    identity: (value: string | undefined) => { identity = value; },
    validation: (value: typeof validation) => { validation = value; },
    tick: () => {
      const entry = timers.entries().next().value;
      assert.ok(entry); timers.delete(entry[0]); entry[1].callback();
    },
  };
}

// TEST 1: Offline failure retains `pending = true` and schedules a retry; immediate reconnect `request()` recovers and clears `pending`.
test('offline foreground failure retains recovery and network reconnect retries immediately', async () => {
  const f = setup();

  // First attempt fails with an offline error -> logs `'validate'`, `'error'`, and schedules 1 timer.
  f.validation(async () => { throw new Error('offline'); });
  f.recovery.request(); await settle();
  assert.deepEqual(f.calls, ['validate', 'error']); assert.equal(f.timers.size, 1);

  // Network reconnects and calls `request()` immediately -> validates, resumes, refreshes, and cancels timer.
  f.validation(async () => 'new-token');
  f.recovery.request(); await settle();
  assert.deepEqual(f.calls.slice(-3), ['validate', 'resume', 'refresh:account-A']);
  assert.equal(f.timers.size, 0);

  // Subsequent `request()` while already recovered (`pending === false`) is a no-op.
  f.recovery.request(); await settle();
  assert.equal(f.calls.filter((call) => call === 'resume').length, 1);
});

// TEST 2: Retry delays follow `1000, 2000, 4000, 8000, 16000, 30000, 30000` ms and recover when validation finally returns a token.
test('retries back off to 30 seconds and recover without another foreground event', async () => {
  const f = setup(); f.validation(async () => null);
  f.recovery.request(); await settle();
  for (const delay of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
    assert.equal([...f.timers.values()][0]?.delay, delay);
    f.tick(); await settle();
  }

  f.validation(async () => 'token'); f.tick(); await settle();
  assert.ok(f.calls.includes('resume')); assert.equal(f.timers.size, 0);
});

// TEST 3: Duplicate `request()` calls while a validation is in flight coalesce into that single validation.
test('duplicate reconnect and credential events share one validation', async () => {
  const f = setup(); let finish!: (token: string) => void;
  f.validation(() => new Promise((resolve) => { finish = resolve; }));
  f.recovery.request(); f.recovery.request(); await settle();
  f.recovery.request(); assert.deepEqual(f.calls, ['validate']);
  finish('token'); await settle();
  assert.deepEqual(f.calls, ['validate', 'resume', 'refresh:account-A']);
});

// TEST 4: If the app backgrounds, switches account, logs out, or disposes while `validate()` is in flight,
// the late resolution is ignored and neither `resume` nor `refresh` runs.
test('late validation cannot resume a backgrounded app or a different account', async () => {
  for (const change of ['background', 'switch', 'logout', 'dispose']) {
    const f = setup(); let finish!: (token: string) => void;
    f.validation(() => new Promise((resolve) => { finish = resolve; }));
    f.recovery.request(); await settle();
    if (change === 'background') { f.foreground(false); f.recovery.suspend(); }
    if (change === 'switch') f.identity('account-B');
    if (change === 'logout') f.identity(undefined);
    if (change === 'dispose') f.recovery.dispose();
    finish('old-token'); await settle();
    assert.deepEqual(f.calls, ['validate'], change); assert.equal(f.timers.size, 0);
  }
});

// TEST 5: `suspend()` cancels pending retry timers and resets backoff; `dispose()` permanently disables recovery.
test('backgrounding and cleanup cancel retries; next foreground starts fresh', async () => {
  const f = setup(); f.validation(async () => { throw new Error('offline'); });
  f.recovery.request(); await settle();
  f.foreground(false); f.recovery.suspend(); assert.equal(f.timers.size, 0);
  f.recovery.request(); await settle(); assert.equal(f.calls.length, 2);
  f.foreground(true); f.validation(async () => 'token');
  f.recovery.request(); await settle(); assert.ok(f.calls.includes('resume'));
  f.recovery.suspend(); f.recovery.dispose(); f.recovery.request(); await settle();
  assert.equal(f.timers.size, 0);
});
