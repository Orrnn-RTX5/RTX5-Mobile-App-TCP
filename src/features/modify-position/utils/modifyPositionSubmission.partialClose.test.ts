// =============================================================================
// FILE: src/features/modify-position/utils/modifyPositionSubmission.partialClose.test.ts
//
// WHAT THIS FILE TESTS (in simple words):
//   Risk-reducing partial closes through the Modify submit path must not be
//   blocked by a stale/missing local quote: with no live protection reference
//   and no fresh validation quote, shrinking the volume still closes the
//   delta, while placing/moving SL/TP still requires the live reference.
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  executeModifyPositionSubmit,
  type ModifyPositionSubmissionDeps,
} from './modifyPositionSubmission';
import { resolveTradeVolumeConstraints } from './tradeVolume';

function makeDeps() {
  const closeCalls: Array<{ ticketId: number; partialVolume: number | undefined }> = [];
  const commits: Array<{ ticketId: number; remainingVolume: number }> = [];
  const deps: ModifyPositionSubmissionDeps = {
    isSessionCurrent: () => true,
    // Stale feed: no fresh validation quote at all.
    getFreshValidationQuote: () => null,
    modifyPosition: async () => { throw new Error('modifyPosition must not be called'); },
    closePosition: async (ticketId: number, partialVolume?: number) => {
      closeCalls.push({ ticketId, partialVolume });
      return { status: 'partial_closed' };
    },
    placeMarketOrder: async () => { throw new Error('placeMarketOrder must not be called'); },
    modifyPendingOrder: async () => { throw new Error('modifyPendingOrder must not be called'); },
    onPatchPositionLocal: () => undefined,
    onCommitPartialCloseLocal: (ticketId: number, remainingVolume: number) => {
      commits.push({ ticketId, remainingVolume });
    },
    onTombstoneFullCloseLocal: () => undefined,
    onRemovePositionLocal: () => undefined,
    onRefreshPositions: () => undefined,
    onRefreshPendingOrders: () => undefined,
    onRefreshHistory: () => undefined,
  };
  return { deps, closeCalls, commits };
}

const position = {
  id: 123,
  symbol: 'EURUSD',
  side: 'BUY' as const,
  volume: 1,
  openPrice: 1.1,
  sl: 0,
  tp: 0,
};

function baseParams(overrides: {
  volumeInput?: string;
  slInput?: string;
  hasProtectionReference?: boolean;
} = {}) {
  return {
    position,
    initialLevels: { sl: 0, tp: 0, comment: '' },
    volumeInput: overrides.volumeInput ?? '0.5',
    slInput: overrides.slInput ?? '',
    tpInput: '',
    commentInput: '',
    digits: 5,
    tickSize: 0.00001,
    volumeConstraints: resolveTradeVolumeConstraints({ positionVolume: 1, isCloseMode: false }),
    hasProtectionReference: overrides.hasProtectionReference ?? false,
  };
}

test('partial close via modify submit proceeds without a live protection reference', async () => {
  const { deps, closeCalls, commits } = makeDeps();

  const outcome = await executeModifyPositionSubmit(baseParams(), deps);

  assert.equal(outcome.ok, true);
  assert.deepEqual(closeCalls, [{ ticketId: 123, partialVolume: 0.5 }]);
  assert.deepEqual(commits, [{ ticketId: 123, remainingVolume: 0.5 }]);
});

test('placing SL/TP still requires a live protection reference', async () => {
  const { deps, closeCalls } = makeDeps();

  const outcome = await executeModifyPositionSubmit(
    baseParams({ volumeInput: '1', slInput: '1.09000' }),
    deps,
  );

  assert.equal(outcome.ok, false);
  assert.match(outcome.error ?? '', /No live price is available/);
  assert.deepEqual(closeCalls, []);
});
