// ============================================================================
// FILE: src/features/trade/bulkClose.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit and source-contract tests for closing multiple open trading positions
//   in one batch ("Bulk Close"). Verifies sequential single-flight sending,
//   stopping immediately on server/network/session outages while continuing
//   past single-position rejections, preserving real error messages, and
//   halting safely if the user switches accounts mid-batch.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { createTradingApiError } from '../../api/tradingErrors';
import { resolveBulkCloseFeedback, runBulkClose } from './bulkClose';
import {
  playTradeSound,
  registerTradeSoundNativeHost,
  resetTradeSoundEngineForTests,
  type TradeSoundKind,
} from '../../services/tradeSoundEngine';
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  captureActiveBrokerSessionProvenance,
  isActiveBrokerSessionCurrent,
  isActiveBrokerSessionProvenanceCurrent,
  updateActiveBrokerSessionCredentials,
} from '../../state/activeBrokerSession';

// Verify an immediate 503 engine outage stops the batch after the first ticket and skips the rest
test('503 ENGINE_CLOSE_UNAVAILABLE on the first close stops the batch without retries', async () => {
  const attempted: number[] = [];
  const summary = await runBulkClose([1, 2, 3, 4], async (ticket) => {
    attempted.push(ticket);
    throw createTradingApiError(503, {
      error: 'ENGINE_CLOSE_UNAVAILABLE',
      message: 'engine close unavailable',
    });
  });

  assert.deepEqual(attempted, [1], 'only one close is sent');
  assert.equal(summary.failed, 4);
  assert.ok(summary.stopError);
  assert.deepEqual(
    summary.results.map((result) => result.status === 'rejected' && result.skipped),
    [false, true, true, true],
  );
});

// Verify a single-position conflict (like 409 state changed) does not abort closing remaining positions
test('ordinary failures do not stop the rest of the batch', async () => {
  const attempted: number[] = [];
  const summary = await runBulkClose([1, 2, 3], async (ticket) => {
    attempted.push(ticket);
    if (ticket === 1) {
      throw createTradingApiError(409, { error: 'POSITION_STATE_CHANGED', message: 'changed' });
    }
  });

  assert.deepEqual(attempted.sort(), [1, 2, 3]);
  assert.equal(summary.failed, 1);
  assert.equal(summary.stopError, null);
});

// Verify an engine outage mid-batch keeps earlier successes and skips all remaining unsent tickets
test('an engine outage later in the batch stops all subsequent sends', async () => {
  const attempted: number[] = [];
  const summary = await runBulkClose([1, 2, 3, 4], async (ticket) => {
    attempted.push(ticket);
    if (ticket === 2) {
      throw createTradingApiError(503, { error: 'ENGINE_CLOSE_UNAVAILABLE', message: 'x' });
    }
  });

  assert.deepEqual(attempted, [1, 2]);
  assert.equal(summary.failed, 3);
  assert.equal(summary.results[0].status, 'fulfilled');
  assert.ok(summary.stopError);
});

// Verify BulkOperationScreen delegates to sequential bulk close, shows real feedback, and checks account identity
test('BulkOperationScreen presents the original error and guards each send against account switches', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/trade/BulkOperationScreen.tsx'),
    'utf8',
  );

  assert.match(source, /await runBulkClose\(\s*snapshots,\s*\(position\) => positionsApi\.closePosition\(position\.id\),/);
  assert.doesNotMatch(source, /Promise\.allSettled\(/);
  assert.match(source, /const feedback = resolveBulkCloseFeedback\(summary\)/);
  assert.match(source, /Alert\.alert\(t\(feedback\.title\), t\(feedback\.message\)\)/);
  assert.doesNotMatch(source, /closes failed|Some positions could not be closed/);
  assert.match(source, /assertCurrent: \(\) => \{[\s\S]*isActiveBrokerSessionCurrent\(actionProvenance\.identity\)/);
  assert.doesNotMatch(source, /isActiveBrokerSessionProvenanceCurrent/);
  assert.match(source, /const retainLivePositions = isScreenFocused && !isRunning && !runningRef\.current/);
  assert.doesNotMatch(source, /if \(!isScreenFocused\) \{\s*return <View/);
});

// Verify bulk close runs strictly one ticket at a time so requests never overlap concurrently
test('only one close is in flight and every ticket is sent exactly once', async () => {
  let inFlight = 0;
  let peakInFlight = 0;
  const attempted: number[] = [];
  const releases: Array<() => void> = [];
  const batch = runBulkClose([1, 2, 3], async (ticket) => {
    attempted.push(ticket);
    inFlight += 1;
    peakInFlight = Math.max(peakInFlight, inFlight);
    await new Promise<void>((resolve) => releases.push(resolve));
    inFlight -= 1;
  });

  for (let index = 0; index < 3; index += 1) {
    assert.deepEqual(attempted, [1, 2, 3].slice(0, index + 1));
    releases[index]();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }

  const summary = await batch;
  assert.equal(peakInFlight, 1);
  assert.equal(summary.failed, 0);
  assert.equal(resolveBulkCloseFeedback(summary), null);
});

for (const { error, title, kind } of [
  { error: new TypeError('Network request failed'), title: 'Trading Connection Failed', kind: 'backend-unavailable' },
  { error: new Error('Request timed out after 35000ms'), title: 'Trading Request Timed Out', kind: 'backend-unavailable' },
  { error: createTradingApiError(429, { message: 'Too many requests' }, { 'retry-after': '4' }), title: 'Rate Limited', kind: 'rate-limit' },
  { error: createTradingApiError(429, { error: 'ORDER_RATE_LIMITED', message: 'Slow down' }), title: 'Rate Limited', kind: 'rate-limit' },
  { error: createTradingApiError(401, { message: 'Session expired' }), title: 'Session Expired', kind: 'session-expired' },
  { error: createTradingApiError(503, { error: 'NO_FRESH_QUOTE', message: 'Price unavailable' }), title: 'Request Rejected', kind: 'backend-rejection' },
  { error: createTradingApiError(202, { error: 'ORDER_CONFIRMATION_PENDING', message: 'Still processing' }), title: 'Confirmation Pending', kind: 'backend-rejection' },
]) {
  // Verify each batch-stopping error halts subsequent sends and maps to its exact user feedback category
  test(`${title} stops remaining closes without retrying and preserves the actual feedback`, async () => {
    const attempted: number[] = [];
    const summary = await runBulkClose([1, 2, 3], async (ticket) => {
      attempted.push(ticket);
      throw error;
    });

    assert.deepEqual(attempted, [1]);
    assert.equal(summary.stopError, error);
    assert.deepEqual(summary.results.map(result => result.status === 'rejected' && result.skipped), [false, true, true]);
    const feedback = resolveBulkCloseFeedback(summary);
    assert.equal(feedback?.title, title);
    assert.equal(feedback?.kind, kind);
    if ('status' in error) assert.equal(feedback?.status, error.status);
    if (feedback?.status === 429 && !('data' in error && (error.data as { error?: string }).error)) {
      assert.equal(feedback.retryAfterSeconds, 4);
    }
  });
}

// Verify a single-symbol Market Closed rejection still closes other tickets and reports Market Closed
test('position-specific failures preserve the real rejection while other positions close', async () => {
  const error = createTradingApiError(409, { error: 'MARKET_CLOSED', message: 'Closed for this symbol' });
  const attempted: number[] = [];
  const summary = await runBulkClose([1, 2, 3], async (ticket) => {
    attempted.push(ticket);
    if (ticket === 2) throw error;
  });

  assert.deepEqual(attempted, [1, 2, 3]);
  assert.equal(summary.failed, 1);
  assert.equal(summary.stopError, null);
  assert.equal(resolveBulkCloseFeedback(summary)?.title, 'Market Closed');
  assert.equal(resolveBulkCloseFeedback(summary)?.status, 409);
});

// Verify a fatal network error occurring after a single-position rejection becomes the reported alert
test('a later batch-wide error takes priority over an earlier position rejection', async () => {
  const summary = await runBulkClose([1, 2, 3], async (ticket) => {
    if (ticket === 1) throw createTradingApiError(409, { error: 'MARKET_CLOSED' });
    throw new TypeError('Network request failed');
  });

  assert.equal(resolveBulkCloseFeedback(summary)?.title, 'Trading Connection Failed');
});

// Verify passing an empty ticket list sends zero requests and produces no error alert
test('empty batches send nothing and have no error feedback', async () => {
  const summary = await runBulkClose([], async () => { assert.fail('must not send'); });
  assert.equal(summary.failed, 0);
  assert.equal(resolveBulkCloseFeedback(summary), null);
});

// Verify rotating auth tokens mid-batch allows continuing, whereas switching accounts stops further sends
test('a token refresh keeps the batch current, but an account switch prevents further sends', async () => {
  __resetActiveBrokerSessionForTests();
  try {
    activateBrokerSession(beginActiveBrokerSessionTransition(), {
      brokerId: 'broker-a', accountLogin: '10001',
      apiBase: 'https://services.broker-a.com/api/v2',
      feedWsBase: 'wss://services.broker-a.com/ws/feed',
      feedStatusUrl: 'https://services.broker-a.com/ws/feed/status',
      servicesDomain: 'services.broker-a.com', configVersion: 'cfg-1',
    }, { accessToken: 'access-a', refreshToken: 'refresh-a', expiresAt: '2099-01-01T00:00:00Z' });

    const provenance = captureActiveBrokerSessionProvenance()!;
    const attempted: number[] = [];
    const summary = await runBulkClose([1, 2, 3, 4], async (ticket) => {
      attempted.push(ticket);
      if (ticket === 1) {
        assert.equal(updateActiveBrokerSessionCredentials(provenance.identity, {
          accessToken: 'access-new', refreshToken: 'refresh-new', expiresAt: '2099-01-01T00:00:00Z',
        }), true);

        assert.equal(isActiveBrokerSessionProvenanceCurrent(provenance), false);
        assert.equal(isActiveBrokerSessionCurrent(provenance.identity), true);
      }

      if (ticket === 2) beginActiveBrokerSessionTransition();
    }, {
      assertCurrent: () => {
        if (!isActiveBrokerSessionCurrent(provenance.identity)) {
          throw Object.assign(new Error('Session changed'), { name: 'StaleBrokerSessionError' });
        }
      },
    });

    assert.deepEqual(attempted, [1, 2]);
    assert.deepEqual(summary.results.map(result => result.status), ['fulfilled', 'fulfilled', 'rejected', 'rejected']);
    assert.ok(summary.stopError);
  } finally {
    __resetActiveBrokerSessionForTests();
  }
});

// Verify closing multiple positions via runBulkClose plays at most ONE close sound across the entire batch
test('runBulkClose plays close sound exactly once across all closed trades, even when round-trips span seconds or ticket 1 fails', async () => {
  resetTradeSoundEngineForTests();
  const played: TradeSoundKind[] = [];
  const unreg = registerTradeSoundNativeHost({
    isReady: () => true,
    play: (kind) => played.push(kind),
  });

  try {
    let clockMs = 50_000;

    // 1. First ticket fails (409), remaining 4 succeed 600 ms apart -> strictly 1 close sound.
    const summary = await runBulkClose([101, 102, 103, 104, 105], async (ticket) => {
      clockMs += 600;
      if (ticket === 101) {
        throw createTradingApiError(409, { error: 'POSITION_STATE_CHANGED', message: 'changed' });
      }
      playTradeSound('close', { dedupeKey: `close:${ticket}`, triggerHaptic: false, nowMs: clockMs });
      return { ticket };
    });

    assert.equal(summary.failed, 1);
    assert.deepEqual(played, ['close']);

    // 2. After the bulk batch completes, a later individual close plays its own close sound normally.
    clockMs += 600;
    assert.equal(playTradeSound('close', { dedupeKey: 'close:200', triggerHaptic: false, nowMs: clockMs }), true);
    assert.deepEqual(played, ['close', 'close']);

    // 3. A batch where every ticket fails plays zero sounds.
    const failedSummary = await runBulkClose([301, 302], async () => {
      throw createTradingApiError(503, { error: 'ENGINE_CLOSE_UNAVAILABLE', message: 'down' });
    });
    assert.equal(failedSummary.failed, 2);
    assert.deepEqual(played, ['close', 'close']);
  } finally {
    unreg();
    resetTradeSoundEngineForTests();
  }
});
