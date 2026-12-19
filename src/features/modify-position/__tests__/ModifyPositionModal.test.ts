import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  buildDomLadder,
  computeSpreadPoints,
  computeTickChartScale,
  DEFAULT_PROTECTION_BUFFER_POINTS,
  defaultProtectionLevel,
  formatPriceWithCommas,
  formatPriceWithDigits,
  isOnTickGrid,
  parseProtectionInput,
  pendingOrderPriceViolation,
  pendingProtectionViolation,
  pointsToPrice,
  priceToPoints,
  protectionLevelViolation,
  resolveChartTagPositions,
  roundLevelOutwardToTick,
  roundLevelToTickGrid,
} from '../utils/protectionMath';
import {
  computeVolumeDelta,
  formatContractVolumeChip,
  formatTradeVolume,
  normalizeTradeVolumeInput,
  resolveTradeVolumeConstraints,
  sanitizeVolumeDraft,
  stepTradeVolume,
  validateCloseVolume,
  validateMarketOrderVolume,
  validateModifyVolume,
  type TradeVolumeConstraints,
} from '../utils/tradeVolume';
import {
  extractErrorCode,
  extractErrorStatus,
  formatOrderError,
  isProtectionRefusalError,
  resolveProtectionRefusalMessage,
  scrubSensitiveErrorText,
} from '../utils/orderError';
import {
  CLOSE_REASON_LABELS,
  applyStalePositionRefusal,
  parseStalePositionRefusal,
} from '../utils/stalePositionRefusal';
import {
  SESSION_CHANGED_ERROR,
  executeClosePositionSubmit,
  executeMarketOrderFromDialog,
  executeModifyPendingOrderSubmit,
  executeModifyPositionSubmit,
  type ModifyPositionSubmissionDeps,
} from '../utils/modifyPositionSubmission';
import {
  closeModifyPositionModal,
  createModifyPositionModalController,
  isModifyPositionModalVisible,
  openModifyPositionModal,
} from '../modifyPositionModalController';
import { getModifyPositionPalette } from '../theme';
import { GDark, GLight } from '../../../ui/theme/glass';
import type { ModifyPositionTarget, TradeValidationQuote } from '../types';

const featureDir = path.resolve(__dirname, '..');
const modalSource = readFileSync(path.join(featureDir, 'ModifyPositionModal.tsx'), 'utf8');
const formSource = readFileSync(path.join(featureDir, 'ModifyPositionForm.tsx'), 'utf8');
const runtimeDepsSource = readFileSync(
  path.join(featureDir, 'utils/modifyPositionRuntimeDeps.ts'),
  'utf8',
);

function approx(actual: number, expected: number, tolerance = 1e-6): void {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`,
  );
}

function makeConstraints(overrides: Partial<TradeVolumeConstraints> = {}): TradeVolumeConstraints {
  return {
    step: 0.01,
    min: 0.01,
    max: 5,
    modifyStepperMax: 6,
    precision: 2,
    ...overrides,
  };
}

function makePosition(overrides: Partial<ModifyPositionTarget> = {}): ModifyPositionTarget {
  return {
    id: 123,
    symbol: 'XAUUSD',
    side: 'BUY',
    volume: 1,
    openPrice: 3780,
    sl: 0,
    tp: 0,
    comment: '',
    ...overrides,
  };
}

interface RecordedDeps {
  deps: ModifyPositionSubmissionDeps;
  order: string[];
  modifyCalls: Array<{ ticketId: number; payload: unknown; symbol: string }>;
  closeCalls: Array<{ ticketId: number; partialVolume: number | undefined }>;
  placeCalls: Array<Record<string, unknown>>;
  modifyPendingCalls: Array<{ ticketId: number; payload: unknown }>;
  patchCalls: Array<{ ticketId: number; patch: unknown }>;
  commitPartialCalls: Array<{ ticketId: number; remainingVolume: number }>;
  tombstoneCalls: number[];
  removeCalls: number[];
  refreshPositions: number;
  refreshHistory: number;
  refreshPending: number;
  feedbackSuccess: string[];
  setSessionCurrent: (value: boolean) => void;
}

function makeDeps(
  overrides: Partial<ModifyPositionSubmissionDeps> | undefined | null = {},
  quote: TradeValidationQuote | null = { bid: 3782.65, ask: 3783.65, feedActivityMs: 1 },
): RecordedDeps {
  const rec = {
    order: [] as string[],
    modifyCalls: [] as RecordedDeps['modifyCalls'],
    closeCalls: [] as RecordedDeps['closeCalls'],
    placeCalls: [] as RecordedDeps['placeCalls'],
    modifyPendingCalls: [] as RecordedDeps['modifyPendingCalls'],
    patchCalls: [] as RecordedDeps['patchCalls'],
    commitPartialCalls: [] as RecordedDeps['commitPartialCalls'],
    tombstoneCalls: [] as number[],
    removeCalls: [] as number[],
    refreshPositions: 0,
    refreshHistory: 0,
    refreshPending: 0,
    feedbackSuccess: [] as string[],
  };
  let sessionCurrent = true;

  const deps: ModifyPositionSubmissionDeps = {
    isSessionCurrent: () => sessionCurrent,
    getFreshValidationQuote: () => quote,
    modifyPosition: async (ticketId, payload, symbol) => {
      rec.order.push('modifyPosition');
      rec.modifyCalls.push({ ticketId, payload, symbol });
    },
    closePosition: async (ticketId, partialVolume) => {
      rec.order.push('closePosition');
      rec.closeCalls.push({ ticketId, partialVolume });
    },
    placeMarketOrder: async (payload) => {
      rec.order.push('placeMarketOrder');
      rec.placeCalls.push(payload as unknown as Record<string, unknown>);
    },
    modifyPendingOrder: async (ticketId, payload) => {
      rec.order.push('modifyPendingOrder');
      rec.modifyPendingCalls.push({ ticketId, payload });
    },
    onPatchPositionLocal: (ticketId, patch) => {
      rec.order.push('onPatchPositionLocal');
      rec.patchCalls.push({ ticketId, patch });
    },
    onCommitPartialCloseLocal: (ticketId, remainingVolume) => {
      rec.order.push('onCommitPartialCloseLocal');
      rec.commitPartialCalls.push({ ticketId, remainingVolume });
    },
    onTombstoneFullCloseLocal: (ticketId) => {
      rec.order.push('onTombstoneFullCloseLocal');
      rec.tombstoneCalls.push(ticketId);
    },
    onRemovePositionLocal: (ticketId) => {
      rec.order.push('onRemovePositionLocal');
      rec.removeCalls.push(ticketId);
    },
    onRefreshPositions: () => {
      rec.order.push('onRefreshPositions');
      rec.refreshPositions += 1;
    },
    onRefreshPendingOrders: () => {
      rec.order.push('onRefreshPendingOrders');
      rec.refreshPending += 1;
    },
    onRefreshHistory: () => {
      rec.order.push('onRefreshHistory');
      rec.refreshHistory += 1;
    },
    onFeedbackSuccess: (side) => {
      rec.order.push('onFeedbackSuccess');
      rec.feedbackSuccess.push(side);
    },
    ...(overrides ?? {}),
  };

  const result: RecordedDeps = {
    deps,
    order: rec.order,
    modifyCalls: rec.modifyCalls,
    closeCalls: rec.closeCalls,
    placeCalls: rec.placeCalls,
    modifyPendingCalls: rec.modifyPendingCalls,
    patchCalls: rec.patchCalls,
    commitPartialCalls: rec.commitPartialCalls,
    tombstoneCalls: rec.tombstoneCalls,
    removeCalls: rec.removeCalls,
    get refreshPositions() {
      return rec.refreshPositions;
    },
    get refreshHistory() {
      return rec.refreshHistory;
    },
    get refreshPending() {
      return rec.refreshPending;
    },
    feedbackSuccess: rec.feedbackSuccess,
    setSessionCurrent: (value: boolean) => {
      sessionCurrent = value;
    },
  };
  return result;
}

// ---------------------------------------------------------------------------
// 1. Fresh open & draft preservation
// ---------------------------------------------------------------------------

test('1: dialog key depends only on kind, ticket id, symbol and mode (stable across P&L updates)', () => {
  const start = modalSource.indexOf('export function buildModifyDialogKey');
  const end = modalSource.indexOf('function parseStopsLevel');
  assert.ok(start >= 0 && end > start, 'buildModifyDialogKey source must be locatable');
  const slice = modalSource.slice(start, end);

  assert.match(slice, /Pick<ModifyPositionTarget, 'id' \| 'symbol'>/);
  assert.ok(
    slice.includes('`${kind}:${position.id}:${position.symbol.trim().toUpperCase()}:${initialMode}`'),
    'key template must be kind:id:SYMBOL:mode only',
  );
  // P&L-only fields must never enter the key, otherwise drafts reset on every tick.
  for (const forbidden of ['openPrice', 'volume', 'pnl', 'profit', 'pricePnl', 'swap', 'commission']) {
    assert.ok(!slice.includes(forbidden), `dialog key must not depend on ${forbidden}`);
  }

  // Source wiring: the key is computed from kind/position/initialMode and the
  // content component is mounted keyed by it, so same key keeps drafts.
  assert.ok(modalSource.includes('buildModifyDialogKey(kind, position, initialMode)'));
  assert.ok(modalSource.includes('<ModifyPositionDialogContent'));
  assert.ok(modalSource.includes('key={dialogKey}'));
  // The keyed content owns every draft field.
  for (const needle of ['volumeInput', 'slDraft', 'tpDraft', 'commentInput']) {
    assert.ok(modalSource.includes(needle), `content should own ${needle} draft state`);
  }
});

test('1: controller revision, open/close and subscribe behaviour', () => {
  const controller = createModifyPositionModalController();
  const initial = controller.getSnapshot();
  assert.equal(initial.revision, 0);
  assert.equal(initial.visible, false);
  assert.equal(initial.target, null);
  assert.equal(controller.isVisible(), false);
  assert.equal(controller.close(), false, 'closing an already closed modal is a no-op');

  let notifications = 0;
  const unsubscribe = controller.subscribe(() => {
    notifications += 1;
  });

  const target = makePosition();
  const rev1 = controller.open({
    kind: 'position',
    initialMode: 'close',
    target,
    sessionScope: 'broker-a',
    initialFocusProtection: 'sl',
  });
  assert.equal(rev1, 1);
  assert.equal(controller.isVisible(), true);
  const snap1 = controller.getSnapshot();
  assert.equal(snap1.visible, true);
  assert.equal(snap1.kind, 'position');
  assert.equal(snap1.initialMode, 'close');
  assert.equal(snap1.target, target);
  assert.equal(snap1.sessionScope, 'broker-a');
  assert.equal(snap1.initialFocusProtection, 'sl');
  assert.equal(notifications, 1);

  // Re-opening bumps the revision again (fresh ticket/mode remount signal).
  const rev2 = controller.open({ kind: 'pending-order', target: makePosition({ id: 456 }) });
  assert.equal(rev2, 2);
  assert.equal(controller.getSnapshot().kind, 'pending-order');
  assert.equal(controller.getSnapshot().initialMode, 'modify');
  assert.equal(notifications, 2);

  // Stale-revision close is refused; matching revision closes.
  assert.equal(controller.close(rev1), false);
  assert.equal(controller.isVisible(), true);
  assert.equal(notifications, 2);
  assert.equal(controller.close(rev2), true);
  assert.equal(controller.isVisible(), false);
  assert.equal(controller.getSnapshot().revision, 3);
  assert.equal(controller.close(), false, 'second close without a visible modal is a no-op');

  unsubscribe();
  const rev3 = controller.open({ kind: 'position', target });
  assert.equal(rev3, 4);
  assert.equal(notifications, 3, 'unsubscribed listener must not fire again');
  assert.equal(controller.close(rev3), true);
});

test('1: shared singleton helpers open, report and close the modal', () => {
  const rev = openModifyPositionModal({ kind: 'position', target: makePosition({ id: 789 }) });
  assert.equal(typeof rev, 'number');
  assert.equal(isModifyPositionModalVisible(), true);
  assert.equal(closeModifyPositionModal(rev + 999), false, 'wrong revision must not close');
  assert.equal(isModifyPositionModalVisible(), true);
  assert.equal(closeModifyPositionModal(rev), true);
  assert.equal(isModifyPositionModalVisible(), false);
});

// ---------------------------------------------------------------------------
// 2. Auto-seed & re-seed on quote cross
// ---------------------------------------------------------------------------

test('2: defaultProtectionLevel outward rounding on XAUUSD (2 digits), BUY and SELL', () => {
  // bid 3782.65 / ask 3783.65: spread 100 pts dominates the 5-pt buffer.
  assert.equal(defaultProtectionLevel('BUY', 'SL', 3782.65, 3783.65, 2), 3781.65);
  assert.equal(defaultProtectionLevel('BUY', 'TP', 3782.65, 3783.65, 2), 3783.65);
  assert.equal(defaultProtectionLevel('SELL', 'SL', 3782.65, 3783.65, 2), 3784.65);
  assert.equal(defaultProtectionLevel('SELL', 'TP', 3782.65, 3783.65, 2), 3782.65);
});

test('2: defaultProtectionLevel outward rounding on EURUSD (5 digits), BUY and SELL', () => {
  // bid 1.08810 / ask 1.08820: spread 10 pts.
  assert.equal(defaultProtectionLevel('BUY', 'SL', 1.0881, 1.0882, 5), 1.088);
  assert.equal(defaultProtectionLevel('BUY', 'TP', 1.0881, 1.0882, 5), 1.0882);
  assert.equal(defaultProtectionLevel('SELL', 'SL', 1.0881, 1.0882, 5), 1.0883);
  assert.equal(defaultProtectionLevel('SELL', 'TP', 1.0881, 1.0882, 5), 1.0881);
});

test('2: seed distance is max(stopsLevel, liveSpreadPts, 5) with the 5-point floor', () => {
  assert.equal(DEFAULT_PROTECTION_BUFFER_POINTS, 5);
  // Zero spread -> the 5-point buffer floor applies (5 * 0.01 = 0.05 on XAUUSD).
  assert.equal(defaultProtectionLevel('BUY', 'SL', 3782.65, 3782.65, 2), 3782.6);
  assert.equal(defaultProtectionLevel('BUY', 'TP', 3782.65, 3782.65, 2), 3782.7);
  // stopsLevel 50 dominates a 10-point live spread on EURUSD (50 * 0.00001 = 0.0005).
  assert.equal(defaultProtectionLevel('BUY', 'SL', 1.0881, 1.0882, 5, null, 50), 1.0876);
  assert.equal(defaultProtectionLevel('SELL', 'TP', 1.0881, 1.0882, 5, null, 50), 1.0877);
  // A stopsLevel below the live spread loses to the spread.
  assert.equal(defaultProtectionLevel('BUY', 'SL', 1.0881, 1.0882, 5, null, 3), 1.088);
});

test('2: seeds round outward to a coarser tick grid and reject unusable inputs', () => {
  // Tick size 0.05: BUY SL raw 3782.62 floors to 3782.60, TP raw 3782.72 ceils to 3782.75.
  assert.equal(defaultProtectionLevel('BUY', 'SL', 3782.67, 3782.67, 2, 0.05), 3782.6);
  assert.equal(defaultProtectionLevel('BUY', 'TP', 3782.67, 3782.67, 2, 0.05), 3782.75);
  assert.equal(roundLevelOutwardToTick(3782.62, true, 2, 0.05), 3782.6);
  assert.equal(roundLevelOutwardToTick(3782.62, false, 2, 0.05), 3782.65);
  assert.equal(roundLevelOutwardToTick(3782.65, true, 2), 3782.65, 'on-grid price stays put');

  assert.equal(defaultProtectionLevel('BUY', 'SL', 3782.65, 3783.65, null), null, 'unknown digits -> no seed');
  assert.equal(defaultProtectionLevel('BUY', 'SL', 0, 3783.65, 2), null, 'zero bid -> no seed');
  assert.equal(defaultProtectionLevel('BUY', 'SL', 0.03, 0.03, 2), null, 'seed would go <= 0 -> null');
});

test('2: an untouched seed that the live quote crosses is recomputed; pending orders never auto-seed', () => {
  const digits = 2;
  const seed1 = defaultProtectionLevel('BUY', 'SL', 3782.65, 3783.65, digits);
  assert.equal(seed1, 3781.65);
  // Still valid against the same quote...
  assert.equal(
    protectionLevelViolation({
      side: 'BUY',
      role: 'SL',
      price: seed1 as number,
      liveQuote: { bid: 3782.65, ask: 3783.65, feedActivityMs: 1 },
      digits,
    }),
    null,
  );
  // ...but after Bid falls through the seed, the seed violates and must be recomputed lower.
  const crossedQuote = { bid: 3781.5, ask: 3782.5, feedActivityMs: 2 };
  assert.notEqual(
    protectionLevelViolation({ side: 'BUY', role: 'SL', price: seed1 as number, liveQuote: crossedQuote, digits }),
    null,
  );
  const seed2 = defaultProtectionLevel('BUY', 'SL', crossedQuote.bid, crossedQuote.ask, digits);
  assert.equal(seed2, 3780.5);
  assert.equal(
    protectionLevelViolation({ side: 'BUY', role: 'SL', price: seed2 as number, liveQuote: crossedQuote, digits }),
    null,
  );

  // Source contract: live-price tracking is gated to open positions with no saved
  // level, no user draft, and unfocused input, so pending orders and already-saved
  // levels never live-preview the market price.
  assert.match(modalSource, /const liveSlPrice =\s*kind === 'position' &&\s*position\.sl === 0 &&\s*slDraft === null &&\s*!slFocused &&\s*liveReferencePrice !== null/);
  assert.match(modalSource, /const liveTpPrice =\s*kind === 'position' &&\s*position\.tp === 0 &&\s*tpDraft === null &&\s*!tpFocused &&\s*liveReferencePrice !== null/);
});

// ---------------------------------------------------------------------------
// 3. Bidirectional price <-> points sync
// ---------------------------------------------------------------------------

test('3: priceToPoints measures from Bid for BUY and from Ask for SELL', () => {
  // BUY reference = Bid 3782.65; SELL reference = Ask 3783.65 (XAUUSD, 2 digits).
  assert.equal(priceToPoints(3781.65, 3782.65, 2), 100);
  assert.equal(priceToPoints(3783.65, 3782.65, 2), 100);
  assert.equal(priceToPoints(3784.65, 3783.65, 2), 100);
  assert.equal(priceToPoints(3782.65, 3783.65, 2), 100);
  // EURUSD, 5 digits: 50 points = 0.00050.
  assert.equal(priceToPoints(1.0876, 1.0881, 5), 50);
  assert.equal(priceToPoints(1.0887, 1.0882, 5), 50);
  assert.equal(priceToPoints(0, 3782.65, 2), 0, 'cleared level -> 0 points');
  assert.equal(priceToPoints(3781.65, 0, 2), 0, 'missing reference -> 0 points');
});

test('3: pointsToPrice writes exact broker-digit prices for every side/role', () => {
  assert.equal(pointsToPrice(100, 'BUY', 'SL', 3782.65, 2), '3781.65');
  assert.equal(pointsToPrice(100, 'BUY', 'TP', 3782.65, 2), '3783.65');
  assert.equal(pointsToPrice(100, 'SELL', 'SL', 3783.65, 2), '3784.65');
  assert.equal(pointsToPrice(100, 'SELL', 'TP', 3783.65, 2), '3782.65');
  assert.equal(pointsToPrice(50, 'BUY', 'SL', 1.0881, 5), '1.08760');
  assert.equal(pointsToPrice(50, 'SELL', 'TP', 1.0882, 5), '1.08770');
  // Round trip: price -> points -> price is stable.
  const pts = priceToPoints(3781.65, 3782.65, 2);
  assert.equal(pointsToPrice(pts, 'BUY', 'SL', 3782.65, 2), '3781.65');
});

test('3: zero/empty points clear the level and huge points clamp safely', () => {
  assert.equal(pointsToPrice(0, 'BUY', 'SL', 3782.65, 2), '', '0 points clears to empty');
  assert.equal(pointsToPrice(Number.NaN, 'BUY', 'SL', 3782.65, 2), '');
  assert.equal(pointsToPrice(-5, 'BUY', 'SL', 3782.65, 2), '');
  // Huge points would drive the price negative: clamp to one tick, never negative.
  const clamped = pointsToPrice(999_999_999, 'BUY', 'SL', 3782.65, 2);
  assert.equal(clamped, '0.01');
  assert.ok(Number(clamped) > 0);
  assert.equal(pointsToPrice(999_999_999, 'SELL', 'TP', 3783.65, 2), '0.01');
  // Reference at/below one tick: empty rather than a bogus price.
  assert.equal(pointsToPrice(999_999, 'BUY', 'SL', 0.01, 2), '');
});

test('3: unknown digits (null) make points unreadable and prices unwritable', () => {
  assert.equal(priceToPoints(3781.65, 3782.65, null), 0);
  assert.equal(pointsToPrice(100, 'BUY', 'SL', 3782.65, null), '');
  assert.equal(pointsToPrice(100, 'SELL', 'TP', 3783.65, null), '');
  assert.equal(computeSpreadPoints(3782.65, 3783.65, 2), 100);
  assert.equal(computeSpreadPoints(3782.65, 3783.65, null), null);
});

// ---------------------------------------------------------------------------
// 4. Live validation & negative guard
// ---------------------------------------------------------------------------

const xauQuote: TradeValidationQuote = { bid: 3782.65, ask: 3783.65, feedActivityMs: 1 };
const eurQuote: TradeValidationQuote = { bid: 1.0881, ask: 1.0882, feedActivityMs: 1 };

test('4: exact wrong-side messages with comma formatting, equality refused', () => {
  assert.equal(
    protectionLevelViolation({ side: 'BUY', role: 'SL', price: 3900, liveQuote: xauQuote, digits: 2 }),
    'SL 3,900.00 must be below Bid 3,782.65',
  );
  assert.equal(
    protectionLevelViolation({ side: 'BUY', role: 'SL', price: 3782.65, liveQuote: xauQuote, digits: 2 }),
    'SL 3,782.65 must be below Bid 3,782.65',
    'SL equal to Bid is refused',
  );
  assert.equal(
    protectionLevelViolation({ side: 'BUY', role: 'TP', price: 1.0881, liveQuote: eurQuote, digits: 5 }),
    'TP 1.08810 must be above Bid 1.08810',
    'TP equal to Bid is refused',
  );
  assert.equal(
    protectionLevelViolation({ side: 'BUY', role: 'TP', price: 3780, liveQuote: xauQuote, digits: 2 }),
    'TP 3,780.00 must be above Bid 3,782.65',
  );
  assert.equal(
    protectionLevelViolation({ side: 'SELL', role: 'SL', price: 3783.65, liveQuote: xauQuote, digits: 2 }),
    'SL 3,783.65 must be above Ask 3,783.65',
    'SELL SL equal to Ask is refused',
  );
  assert.equal(
    protectionLevelViolation({ side: 'SELL', role: 'SL', price: 3780, liveQuote: xauQuote, digits: 2 }),
    'SL 3,780.00 must be above Ask 3,783.65',
  );
  assert.equal(
    protectionLevelViolation({ side: 'SELL', role: 'TP', price: 3783.65, liveQuote: xauQuote, digits: 2 }),
    'TP 3,783.65 must be below Ask 3,783.65',
    'SELL TP equal to Ask is refused',
  );
  assert.equal(
    protectionLevelViolation({ side: 'SELL', role: 'TP', price: 3900, liveQuote: xauQuote, digits: 2 }),
    'TP 3,900.00 must be below Ask 3,783.65',
  );
  // Valid sides pass.
  assert.equal(protectionLevelViolation({ side: 'BUY', role: 'SL', price: 3781.65, liveQuote: xauQuote, digits: 2 }), null);
  assert.equal(protectionLevelViolation({ side: 'BUY', role: 'TP', price: 3783.65, liveQuote: xauQuote, digits: 2 }), null);
  assert.equal(protectionLevelViolation({ side: 'SELL', role: 'SL', price: 3784.65, liveQuote: xauQuote, digits: 2 }), null);
  assert.equal(protectionLevelViolation({ side: 'SELL', role: 'TP', price: 3782.65, liveQuote: xauQuote, digits: 2 }), null);
  assert.equal(formatPriceWithCommas(3900, 2), '3,900.00');
  assert.equal(formatPriceWithDigits(1.0881, 5), '1.08810');
});

test('4: tick-grid, negative and invalid inputs are rejected, never coerced to zero', () => {
  assert.equal(isOnTickGrid(3781.65, 2), true);
  assert.equal(isOnTickGrid(3781.651, 2), false);
  assert.equal(
    protectionLevelViolation({ side: 'BUY', role: 'SL', price: 3781.651, liveQuote: xauQuote, digits: 2 }),
    'SL 3,781.65 must be on the 2-digit price grid',
  );
  assert.equal(
    protectionLevelViolation({ side: 'BUY', role: 'SL', rawInput: '-1.05', liveQuote: xauQuote, digits: 2 }),
    'Stop Loss cannot be negative',
  );
  assert.equal(
    protectionLevelViolation({ side: 'BUY', role: 'TP', rawInput: '-1.05', liveQuote: xauQuote, digits: 2 }),
    'Take Profit cannot be negative',
  );
  assert.equal(
    protectionLevelViolation({ side: 'BUY', role: 'SL', price: -1.05, liveQuote: xauQuote, digits: 2 }),
    'Stop Loss cannot be negative',
  );
  assert.equal(
    protectionLevelViolation({ side: 'BUY', role: 'SL', rawInput: 'abc', liveQuote: xauQuote, digits: 2 }),
    'Stop Loss must be a valid price',
  );
  const parsed = parseProtectionInput('-1.05');
  assert.equal(parsed.isNegative, true);
  assert.equal(parsed.value, -1.05, 'negative input keeps its value so it can be rejected, not silently zeroed');
  assert.deepEqual(parseProtectionInput(''), { isEmpty: true, isNegative: false, isInvalidNumber: false, value: 0 });
  // Cleared (0 / empty) levels are allowed.
  assert.equal(protectionLevelViolation({ side: 'BUY', role: 'SL', price: 0, liveQuote: xauQuote, digits: 2 }), null);
  assert.equal(protectionLevelViolation({ side: 'BUY', role: 'SL', rawInput: '', liveQuote: xauQuote, digits: 2 }), null);
});

test('4: unknown digits send levels unrounded; stale/missing quote fails open to the server', () => {
  assert.equal(roundLevelToTickGrid(3781.657, null, null), 3781.657, 'digits null -> unrounded passthrough');
  assert.equal(roundLevelToTickGrid(3781.657, 2), 3781.66);
  assert.equal(roundLevelToTickGrid(0, 2), 0);
  assert.equal(
    protectionLevelViolation({ side: 'BUY', role: 'SL', price: 3781.657, liveQuote: xauQuote, digits: null }),
    null,
    'no grid check when digits are unknown',
  );
  assert.equal(
    protectionLevelViolation({ side: 'BUY', role: 'SL', price: 99999, liveQuote: null, digits: 2 }),
    null,
    'missing quote fails open (server decides)',
  );
  assert.equal(formatPriceWithDigits(3781.657, null), String(3781.657));
});

test('4: negative SL input blocks a modify submit before any API call', async () => {
  const rec = makeDeps();
  const outcome = await executeModifyPositionSubmit(
    {
      position: makePosition(),
      initialLevels: { sl: 0, tp: 0, comment: '' },
      volumeInput: '1.00',
      slInput: '-1.05',
      tpInput: '',
      commentInput: '',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
      hasProtectionReference: true,
    },
    rec.deps,
  );
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error, 'Stop Loss cannot be negative');
  assert.deepEqual(rec.order, [], 'no API or local call may happen');

  const rec2 = makeDeps();
  const outcome2 = await executeModifyPositionSubmit(
    {
      position: makePosition(),
      initialLevels: { sl: 0, tp: 0, comment: '' },
      volumeInput: '1.00',
      slInput: '',
      tpInput: '-2.50',
      commentInput: '',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
      hasProtectionReference: true,
    },
    rec2.deps,
  );
  assert.equal(outcome2.error, 'Take Profit cannot be negative');
  assert.deepEqual(rec2.order, []);
});

test('4: modify submit without any live price reference refuses with the exact message', async () => {
  const rec = makeDeps();
  const outcome = await executeModifyPositionSubmit(
    {
      position: makePosition({ openPrice: 0 }),
      initialLevels: { sl: 0, tp: 0, comment: '' },
      volumeInput: '1.00',
      slInput: '3781.65',
      tpInput: '',
      commentInput: '',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
      hasProtectionReference: false,
    },
    rec.deps,
  );
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error, 'No live price is available to place Stop Loss or Take Profit levels');
  assert.deepEqual(rec.order, []);
});

// ---------------------------------------------------------------------------
// 5. Volume decrease in modify mode
// ---------------------------------------------------------------------------

test('5: decrease 1.00 -> 0.50 shows an amber -0.50 delta and closes 0.50 after saving SL/TP', async () => {
  const delta = computeVolumeDelta(0.5, 1, 2);
  assert.deepEqual(delta, { direction: 'decrease', absDelta: 0.5, badgeText: '-0.50' });
  // Amber decrease palette in both themes (dark amber / light burnt orange).
  const dark = getModifyPositionPalette(true);
  const light = getModifyPositionPalette(false);
  assert.equal(dark.deltaDecText, '#fcd34d');
  assert.equal(dark.deltaDecBg, 'rgba(245, 158, 11, 0.14)');
  assert.equal(light.deltaDecText, '#92400e');
  assert.ok(formSource.includes('palette.deltaDecBg'), 'form paints decrease badge with deltaDec colors');
  assert.ok(formSource.includes('palette.deltaIncBg'), 'form paints increase badge with deltaInc colors');

  const rec = makeDeps();
  const outcome = await executeModifyPositionSubmit(
    {
      position: makePosition({ volume: 1 }),
      initialLevels: { sl: 0, tp: 0, comment: '' },
      volumeInput: '0.50',
      slInput: '3781.65',
      tpInput: '3783.65',
      commentInput: '',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
      hasProtectionReference: true,
    },
    rec.deps,
  );
  assert.equal(outcome.ok, true);
  const networkOrder = rec.order.filter((name) =>
    ['modifyPosition', 'closePosition', 'placeMarketOrder'].includes(name),
  );
  assert.deepEqual(networkOrder.slice(0, 2), ['modifyPosition', 'closePosition'], 'SL/TP first, then the trim');
  assert.deepEqual(rec.modifyCalls[0].payload, { price_sl: 3781.65, price_tp: 3783.65 });
  assert.deepEqual(rec.closeCalls, [{ ticketId: 123, partialVolume: 0.5 }]);
  assert.deepEqual(rec.commitPartialCalls, [{ ticketId: 123, remainingVolume: 0.5 }]);
  assert.equal(rec.placeCalls.length, 0);
  assert.equal(rec.refreshPositions, 1);
  assert.equal(rec.refreshHistory, 1);
  assert.deepEqual(outcome.savedLevels, { sl: 3781.65, tp: 3783.65, comment: '' });
});

test('5: decrease with unchanged SL/TP skips modifyPosition entirely', async () => {
  const rec = makeDeps();
  const outcome = await executeModifyPositionSubmit(
    {
      position: makePosition({ volume: 1, sl: 3781.65, tp: 3783.65 }),
      initialLevels: { sl: 3781.65, tp: 3783.65, comment: '' },
      volumeInput: '0.50',
      slInput: '3781.65',
      tpInput: '3783.65',
      commentInput: '',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
      hasProtectionReference: true,
    },
    rec.deps,
  );
  assert.equal(outcome.ok, true);
  assert.equal(rec.modifyCalls.length, 0);
  assert.deepEqual(rec.closeCalls, [{ ticketId: 123, partialVolume: 0.5 }]);
  assert.deepEqual(rec.commitPartialCalls, [{ ticketId: 123, remainingVolume: 0.5 }]);
});

test('5: stepTradeVolume is drift-free and the contract chip falls back to an em dash', () => {
  const constraints = makeConstraints();
  let value = 1;
  for (let i = 0; i < 30; i += 1) {
    value = stepTradeVolume(value, -1, constraints, false);
  }
  assert.equal(value, 0.7, '30 steps of 0.01 down from 1.00 land exactly on 0.70');
  assert.equal(stepTradeVolume(1, 1, constraints, false), 1.01);
  assert.equal(stepTradeVolume(0.01, -1, constraints, false), 0.01, 'never steps below min');
  assert.equal(formatTradeVolume(0.5, 2), '0.50');

  assert.equal(formatContractVolumeChip(0.5, null), '—', 'unknown contractSize -> em dash');
  assert.equal(formatContractVolumeChip(0.5, undefined), '—');
  assert.equal(formatContractVolumeChip(0.5, 0), '—');
  assert.equal(formatContractVolumeChip(Number.NaN, 100), '—');
  assert.equal(formatContractVolumeChip(0.5, 100, 'oz'), '50 oz');
  assert.equal(formatContractVolumeChip(1.5, 100), '150');
});

// ---------------------------------------------------------------------------
// 6. Volume increase in modify mode
// ---------------------------------------------------------------------------

test('6: increase 1.00 -> 1.30 shows a blue +0.30 delta and places a +0.30 same-side order', async () => {
  const delta = computeVolumeDelta(1.3, 1, 2);
  assert.deepEqual(delta, { direction: 'increase', absDelta: 0.3, badgeText: '+0.30' });
  const dark = getModifyPositionPalette(true);
  assert.equal(dark.deltaIncText, '#93c5fd');
  assert.equal(dark.deltaIncBg, 'rgba(69, 151, 255, 0.14)');
  assert.equal(getModifyPositionPalette(false).deltaIncText, '#2457a7');

  const longComment = 'x'.repeat(50);
  const rec = makeDeps();
  const outcome = await executeModifyPositionSubmit(
    {
      position: makePosition({ volume: 1, sl: 3781.65, tp: 3783.65 }),
      initialLevels: { sl: 3781.65, tp: 3783.65, comment: '' },
      volumeInput: '1.30',
      slInput: '3781.65',
      tpInput: '3783.65',
      commentInput: longComment,
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
      hasProtectionReference: true,
    },
    rec.deps,
  );
  assert.equal(outcome.ok, true);
  // Comment changed, so step 1 runs first; then the growth order carries levels + capped comment.
  const networkOrder = rec.order.filter((name) =>
    ['modifyPosition', 'closePosition', 'placeMarketOrder'].includes(name),
  );
  assert.deepEqual(networkOrder.slice(0, 2), ['modifyPosition', 'placeMarketOrder']);
  assert.equal(rec.closeCalls.length, 0);
  assert.equal(rec.placeCalls.length, 1);
  const placed = rec.placeCalls[0];
  assert.equal(placed.symbol, 'XAUUSD');
  assert.equal(placed.side, 'BUY');
  approx(placed.volume as number, 0.3);
  assert.equal(placed.price_sl, 3781.65);
  assert.equal(placed.price_tp, 3783.65);
  assert.equal((placed.comment as string).length, 31, 'comment capped at 31 chars');
  assert.equal(rec.refreshPositions, 1);
  assert.equal(rec.refreshHistory, 1);
  assert.deepEqual(rec.feedbackSuccess, ['BUY']);
});

test('6: increase with unchanged SL/TP and comment places the order without modifyPosition', async () => {
  const rec = makeDeps();
  const outcome = await executeModifyPositionSubmit(
    {
      position: makePosition({ volume: 1, sl: 3781.65, tp: 3783.65, comment: 'hi' }),
      initialLevels: { sl: 3781.65, tp: 3783.65, comment: 'hi' },
      volumeInput: '1.30',
      slInput: '3781.65',
      tpInput: '3783.65',
      commentInput: 'hi',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
      hasProtectionReference: true,
    },
    rec.deps,
  );
  assert.equal(outcome.ok, true);
  assert.equal(rec.modifyCalls.length, 0, 'step 1 only runs when something changed');
  assert.equal(rec.placeCalls.length, 1);
  assert.equal(rec.placeCalls[0].price_sl, 3781.65, 'active SL carried into the growth order');
  assert.equal(rec.placeCalls[0].price_tp, 3783.65, 'active TP carried into the growth order');
  assert.equal(rec.placeCalls[0].comment, 'hi');
  assert.equal(rec.refreshPositions, 1);
  assert.equal(rec.refreshHistory, 1);
});

// ---------------------------------------------------------------------------
// 7. Atomic failure protection
// ---------------------------------------------------------------------------

test('7: step 1 failure aborts before any volume change is attempted', async () => {
  for (const volumeInput of ['0.50', '1.30']) {
    const rec = makeDeps({
      modifyPosition: async () => {
        throw new Error('broker unavailable');
      },
    });
    const outcome = await executeModifyPositionSubmit(
      {
        position: makePosition({ volume: 1 }),
        initialLevels: { sl: 0, tp: 0, comment: '' },
        volumeInput,
        slInput: '3781.65',
        tpInput: '3783.65',
        commentInput: '',
        digits: 2,
        tickSize: null,
        volumeConstraints: makeConstraints(),
        hasProtectionReference: true,
      },
      rec.deps,
    );
    assert.equal(outcome.ok, false);
    assert.equal(outcome.error, 'broker unavailable');
    assert.equal(outcome.savedLevels, undefined);
    assert.equal(rec.closeCalls.length, 0, 'closePosition must never run after a step-1 failure');
    assert.equal(rec.placeCalls.length, 0, 'placeMarketOrder must never run after a step-1 failure');
    assert.equal(rec.commitPartialCalls.length, 0);
    assert.equal(rec.patchCalls.length, 0);
  }
});

test('7: decrease step-2 failure reports saved SL/TP and retry skips modifyPosition', async () => {
  const failing = makeDeps({
    closePosition: async () => {
      throw new Error('close path down');
    },
  });
  const params = {
    position: makePosition({ volume: 1 }),
    initialLevels: { sl: 0, tp: 0, comment: '' },
    volumeInput: '0.50',
    slInput: '3781.65',
    tpInput: '3783.65',
    commentInput: '',
    digits: 2,
    tickSize: null as number | null,
    volumeConstraints: makeConstraints(),
    hasProtectionReference: true,
  };
  const first = await executeModifyPositionSubmit(params, failing.deps);
  assert.equal(first.ok, false);
  assert.equal(first.error, 'SL/TP updated, but failed to reduce position volume: close path down');
  assert.deepEqual(first.savedLevels, { sl: 3781.65, tp: 3783.65, comment: '' });
  assert.equal(failing.commitPartialCalls.length, 0, 'no local commit when the broker refused');
  assert.equal(failing.patchCalls.length, 1, 'step-1 levels were patched locally');

  // Retry with the saved levels as the new baseline: step 1 must not resend.
  const retry = makeDeps();
  const second = await executeModifyPositionSubmit(
    { ...params, initialLevels: first.savedLevels as { sl: number; tp: number; comment: string } },
    retry.deps,
  );
  assert.equal(second.ok, true);
  assert.equal(retry.modifyCalls.length, 0, 'retry must not call modifyPosition again');
  assert.deepEqual(retry.closeCalls, [{ ticketId: 123, partialVolume: 0.5 }]);
  assert.deepEqual(retry.commitPartialCalls, [{ ticketId: 123, remainingVolume: 0.5 }]);
});

test('7: increase step-2 failure reports saved SL/TP and retry skips modifyPosition', async () => {
  const failing = makeDeps({
    placeMarketOrder: async () => {
      throw new Error('growth rejected');
    },
  });
  const params = {
    position: makePosition({ volume: 1 }),
    initialLevels: { sl: 0, tp: 0, comment: '' },
    volumeInput: '1.30',
    slInput: '3781.65',
    tpInput: '3783.65',
    commentInput: '',
    digits: 2,
    tickSize: null as number | null,
    volumeConstraints: makeConstraints(),
    hasProtectionReference: true,
  };
  const first = await executeModifyPositionSubmit(params, failing.deps);
  assert.equal(first.ok, false);
  assert.equal(first.error, 'SL/TP updated, but failed to increase position volume: growth rejected');
  assert.deepEqual(first.savedLevels, { sl: 3781.65, tp: 3783.65, comment: '' });
  assert.equal(failing.feedbackSuccess.length, 0);

  const retry = makeDeps();
  const second = await executeModifyPositionSubmit(
    { ...params, initialLevels: first.savedLevels as { sl: number; tp: number; comment: string } },
    retry.deps,
  );
  assert.equal(second.ok, true);
  assert.equal(retry.modifyCalls.length, 0, 'retry must not call modifyPosition again');
  assert.equal(retry.placeCalls.length, 1);
  approx(retry.placeCalls[0].volume as number, 0.3);
});

// ---------------------------------------------------------------------------
// 8. Switch to partial close & close position mode
// ---------------------------------------------------------------------------

test('8: validateCloseVolume rejects over-close and allows a full close below min', () => {
  const constraints = makeConstraints({ min: 0.5, step: 0.01, precision: 2 });
  assert.equal(
    validateCloseVolume('1.50', 1, constraints),
    'Close volume cannot exceed position volume (1.00)',
  );
  assert.equal(validateCloseVolume('0', 1, constraints), 'Close volume must be greater than zero');
  assert.equal(validateCloseVolume('0.10', 1, constraints), 'Close volume must be at least 0.50');
  assert.equal(
    validateCloseVolume('0.505', 1, constraints),
    'Close volume must be a multiple of 0.01',
  );
  // Full close is allowed even when the position volume is below the catalog minimum.
  assert.equal(validateCloseVolume('0.30', 0.3, constraints), null);
  assert.equal(validateCloseVolume('0.50', 1, constraints), null);
  assert.equal(validateModifyVolume('0.50', 1, makeConstraints()), null);
  assert.equal(validateMarketOrderVolume(0, makeConstraints()), 'Volume must be greater than zero');
});

test('8: partial close sends the partial volume and commits only the remainder', async () => {
  const rec = makeDeps();
  const outcome = await executeClosePositionSubmit(
    { position: makePosition({ volume: 1 }), volumeInput: '0.50', volumeConstraints: makeConstraints() },
    rec.deps,
  );
  assert.equal(outcome.ok, true);
  assert.equal(outcome.message, 'Position partially closed');
  assert.deepEqual(rec.closeCalls, [{ ticketId: 123, partialVolume: 0.5 }]);
  assert.deepEqual(rec.commitPartialCalls, [{ ticketId: 123, remainingVolume: 0.5 }]);
  assert.equal(rec.tombstoneCalls.length, 0);
  assert.equal(rec.refreshPositions, 1);
  assert.equal(rec.refreshHistory, 1);
});

test('8: exact full close sends undefined and tombstones locally', async () => {
  const rec = makeDeps();
  const outcome = await executeClosePositionSubmit(
    { position: makePosition({ volume: 1 }), volumeInput: '1.00', volumeConstraints: makeConstraints() },
    rec.deps,
  );
  assert.equal(outcome.ok, true);
  assert.equal(outcome.message, 'Position closed successfully');
  assert.equal(outcome.closedTicket, true);
  assert.deepEqual(rec.closeCalls, [{ ticketId: 123, partialVolume: undefined }]);
  assert.deepEqual(rec.tombstoneCalls, [123]);
  assert.equal(rec.commitPartialCalls.length, 0);
});

test('8: local close state changes only after the broker confirms (never on throw or false)', async () => {
  // Deferred broker confirmation: nothing local may change while it is pending.
  let resolveClose: (() => void) | null = null;
  const gate = new Promise<void>((resolve) => {
    resolveClose = resolve;
  });
  const pendingRec = makeDeps({
    closePosition: async () => {
      await gate;
    },
  });
  const pending = executeClosePositionSubmit(
    { position: makePosition({ volume: 1 }), volumeInput: '0.50', volumeConstraints: makeConstraints() },
    pendingRec.deps,
  );
  assert.equal(pendingRec.commitPartialCalls.length, 0, 'no commit before broker confirmation');
  assert.equal(pendingRec.tombstoneCalls.length, 0);
  assert.equal(pendingRec.refreshPositions, 0);
  (resolveClose as unknown as () => void)();
  const confirmed = await pending;
  assert.equal(confirmed.ok, true);
  assert.deepEqual(pendingRec.commitPartialCalls, [{ ticketId: 123, remainingVolume: 0.5 }]);

  // Broker throws: no tombstone, no commit, no refresh.
  const throwing = makeDeps({
    closePosition: async () => {
      throw new Error('net down');
    },
  });
  const failed = await executeClosePositionSubmit(
    { position: makePosition({ volume: 1 }), volumeInput: '1.00', volumeConstraints: makeConstraints() },
    throwing.deps,
  );
  assert.equal(failed.ok, false);
  assert.equal(failed.error, 'net down');
  assert.equal(throwing.tombstoneCalls.length, 0);
  assert.equal(throwing.commitPartialCalls.length, 0);
  assert.equal(throwing.refreshPositions, 0);
  assert.equal(throwing.refreshHistory, 0);

  // Override returning false is also a refusal.
  const overrideRec = makeDeps();
  const refused = await executeClosePositionSubmit(
    {
      position: makePosition({ volume: 1 }),
      volumeInput: '1.00',
      volumeConstraints: makeConstraints(),
      onClosePositionOverride: async () => false,
    },
    overrideRec.deps,
  );
  assert.equal(refused.ok, false);
  assert.equal(refused.error, 'Failed to close position');
  assert.equal(overrideRec.tombstoneCalls.length, 0);
  assert.equal(overrideRec.closeCalls.length, 0, 'override replaces deps.closePosition');
});

// ---------------------------------------------------------------------------
// 9. Sell by market / Buy by market
// ---------------------------------------------------------------------------

test('9: buy-by-market validates, rounds, caps comment, then feeds back and refreshes', async () => {
  const rec = makeDeps();
  const outcome = await executeMarketOrderFromDialog(
    {
      symbol: 'XAUUSD',
      clickedSide: 'BUY',
      volumeInput: '0.25',
      slInput: '3781.654',
      tpInput: '3783.656',
      commentInput: 'y'.repeat(40),
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
    },
    rec.deps,
  );
  assert.equal(outcome.ok, true);
  assert.equal(outcome.message, 'Buy market order placed successfully');
  assert.equal(rec.placeCalls.length, 1);
  assert.equal(rec.placeCalls[0].side, 'BUY');
  assert.equal(rec.placeCalls[0].volume, 0.25);
  assert.equal(rec.placeCalls[0].price_sl, 3781.65, 'SL rounded to broker digits');
  assert.equal(rec.placeCalls[0].price_tp, 3783.66, 'TP rounded to broker digits');
  assert.equal((rec.placeCalls[0].comment as string).length, 31);
  assert.deepEqual(rec.feedbackSuccess, ['BUY']);
  assert.equal(rec.refreshPositions, 1);
  assert.equal(rec.refreshHistory, 1);
});

test('9: market-order SL/TP are validated against the clicked side and negatives rejected', async () => {
  // SELL SL must sit above Ask; equality is refused.
  const sellRec = makeDeps();
  const sellOutcome = await executeMarketOrderFromDialog(
    {
      symbol: 'XAUUSD',
      clickedSide: 'SELL',
      volumeInput: '0.25',
      slInput: '3783.65',
      tpInput: '',
      commentInput: '',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
    },
    sellRec.deps,
  );
  assert.equal(sellOutcome.ok, false);
  assert.equal(sellOutcome.error, 'SL 3,783.65 must be above Ask 3,783.65');
  assert.equal(sellRec.placeCalls.length, 0);

  // BUY TP must sit above Bid; equality is refused.
  const buyRec = makeDeps();
  const buyOutcome = await executeMarketOrderFromDialog(
    {
      symbol: 'XAUUSD',
      clickedSide: 'BUY',
      volumeInput: '0.25',
      slInput: '',
      tpInput: '3782.65',
      commentInput: '',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
    },
    buyRec.deps,
  );
  assert.equal(buyOutcome.error, 'TP 3,782.65 must be above Bid 3,782.65');
  assert.equal(buyRec.placeCalls.length, 0);

  // Negative SL/TP rejected with the plain-English guard, never sent as 0.
  for (const [slInput, tpInput, expected] of [
    ['-1.05', '', 'Stop Loss cannot be negative'],
    ['', '-1.05', 'Take Profit cannot be negative'],
  ] as const) {
    const rec = makeDeps();
    const outcome = await executeMarketOrderFromDialog(
      {
        symbol: 'XAUUSD',
        clickedSide: 'BUY',
        volumeInput: '0.25',
        slInput,
        tpInput,
        commentInput: '',
        digits: 2,
        tickSize: null,
        volumeConstraints: makeConstraints(),
      },
      rec.deps,
    );
    assert.equal(outcome.error, expected);
    assert.equal(rec.placeCalls.length, 0);
  }

  // A valid SELL goes through with the sell-side message.
  const okRec = makeDeps();
  const ok = await executeMarketOrderFromDialog(
    {
      symbol: 'XAUUSD',
      clickedSide: 'SELL',
      volumeInput: '0.25',
      slInput: '3784.65',
      tpInput: '3782.65',
      commentInput: '',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
    },
    okRec.deps,
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.message, 'Sell market order placed successfully');
  assert.deepEqual(okRec.feedbackSuccess, ['SELL']);
});

// ---------------------------------------------------------------------------
// 10. Pending order mode
// ---------------------------------------------------------------------------

test('10: pendingOrderPriceViolation across all six pending order types', () => {
  const q = eurQuote;
  const digits = 5;
  // Buy Limit: below Ask.
  assert.equal(
    pendingOrderPriceViolation({ orderType: 'buy_limit', side: 'BUY', price: 1.0882, liveQuote: q, digits }),
    'Buy Limit price must be below Ask 1.08820',
  );
  assert.equal(pendingOrderPriceViolation({ orderType: 'buy_limit', side: 'BUY', price: 1.087, liveQuote: q, digits }), null);
  // Sell Limit: above Bid.
  assert.equal(
    pendingOrderPriceViolation({ orderType: 'sell_limit', side: 'SELL', price: 1.0881, liveQuote: q, digits }),
    'Sell Limit price must be above Bid 1.08810',
  );
  assert.equal(pendingOrderPriceViolation({ orderType: 'sell_limit', side: 'SELL', price: 1.089, liveQuote: q, digits }), null);
  // Buy Stop: above Ask.
  assert.equal(
    pendingOrderPriceViolation({ orderType: 'buy_stop', side: 'BUY', price: 1.0882, liveQuote: q, digits }),
    'Buy Stop price must be above Ask 1.08820',
  );
  assert.equal(pendingOrderPriceViolation({ orderType: 'buy_stop', side: 'BUY', price: 1.089, liveQuote: q, digits }), null);
  // Sell Stop: below Bid.
  assert.equal(
    pendingOrderPriceViolation({ orderType: 'sell_stop', side: 'SELL', price: 1.0881, liveQuote: q, digits }),
    'Sell Stop price must be below Bid 1.08810',
  );
  assert.equal(pendingOrderPriceViolation({ orderType: 'sell_stop', side: 'SELL', price: 1.087, liveQuote: q, digits }), null);
  // Buy Stop Limit: limit below trigger, trigger above Ask.
  assert.equal(
    pendingOrderPriceViolation({ orderType: 'buy_stop_limit', side: 'BUY', price: 1.089, limitPrice: 1.0895, liveQuote: q, digits }),
    'Limit Price must be below trigger Price for Buy Stop Limit',
  );
  assert.equal(
    pendingOrderPriceViolation({ orderType: 'buy_stop_limit', side: 'BUY', price: 1.089, limitPrice: 0, liveQuote: q, digits }),
    'Limit Price must be greater than zero',
  );
  assert.equal(
    pendingOrderPriceViolation({ orderType: 'buy_stop_limit', side: 'BUY', price: 1.089, limitPrice: 1.0885, liveQuote: q, digits }),
    null,
  );
  // Sell Stop Limit: limit above trigger, trigger below Bid.
  assert.equal(
    pendingOrderPriceViolation({ orderType: 'sell_stop_limit', side: 'SELL', price: 1.087, limitPrice: 1.0865, liveQuote: q, digits }),
    'Limit Price must be above trigger Price for Sell Stop Limit',
  );
  assert.equal(
    pendingOrderPriceViolation({ orderType: 'sell_stop_limit', side: 'SELL', price: 1.087, limitPrice: 1.0875, liveQuote: q, digits }),
    null,
  );
  // stopsLevel widens the forbidden zone around the executable price.
  assert.equal(
    pendingOrderPriceViolation({ orderType: 'buy_limit', side: 'BUY', price: 1.08815, liveQuote: q, digits, stopsLevel: 10 }),
    'Buy Limit price must be below Ask 1.08820',
  );
  assert.equal(
    pendingOrderPriceViolation({ orderType: 'buy_limit', side: 'BUY', price: 1.08805, liveQuote: q, digits, stopsLevel: 10 }),
    null,
  );
  assert.equal(
    pendingOrderPriceViolation({ orderType: 'buy_limit', side: 'BUY', price: 0, liveQuote: q, digits }),
    'Price must be greater than zero',
  );
});

test('10: pendingProtectionViolation checks SL/TP against the order (or stop-limit limit) price', () => {
  assert.equal(
    pendingProtectionViolation({ side: 'BUY', role: 'SL', price: 100, orderPrice: 100, isStopLimit: false, digits: 2 }),
    'SL 100.00 must be below order price 100.00',
  );
  assert.equal(
    pendingProtectionViolation({ side: 'BUY', role: 'TP', price: 100, orderPrice: 100, isStopLimit: false, digits: 2 }),
    'TP 100.00 must be above order price 100.00',
  );
  assert.equal(
    pendingProtectionViolation({ side: 'SELL', role: 'SL', price: 100, orderPrice: 100, isStopLimit: false, digits: 2 }),
    'SL 100.00 must be above order price 100.00',
  );
  assert.equal(
    pendingProtectionViolation({ side: 'SELL', role: 'TP', price: 100, orderPrice: 100, isStopLimit: false, digits: 2 }),
    'TP 100.00 must be below order price 100.00',
  );
  assert.equal(
    pendingProtectionViolation({ side: 'BUY', role: 'SL', price: 99, orderPrice: 100, isStopLimit: false, digits: 2 }),
    null,
  );
  // Stop-limit orders reference the limit price, not the trigger price.
  assert.equal(
    pendingProtectionViolation({
      side: 'BUY', role: 'SL', price: 95, orderPrice: 100, limitPrice: 90, isStopLimit: true, digits: 2,
    }),
    'SL 95.00 must be below order price 90.00',
  );
  assert.equal(
    pendingProtectionViolation({
      side: 'BUY', role: 'SL', price: 95, orderPrice: 100, limitPrice: 90, isStopLimit: false, digits: 2,
    }),
    null,
  );
  assert.equal(
    pendingProtectionViolation({
      side: 'BUY', role: 'SL', rawInput: '-1.05', price: 95, orderPrice: 100, isStopLimit: false, digits: 2,
    }),
    'Stop Loss cannot be negative',
  );
});

function pendingParams(overrides: Record<string, unknown> = {}) {
  return {
    position: makePosition({ orderType: 'buy_limit', side: 'BUY', openPrice: 1.087, volume: 1 }),
    priceInput: '1.08700',
    limitPriceInput: '',
    slInput: '1.08600',
    tpInput: '1.08900',
    expiryMode: 'GTC' as const,
    expiryDateMs: null,
    initialExpiryMode: 'GTC' as const,
    initialExpirySeconds: null,
    digits: 5,
    tickSize: null,
    stopsLevel: null,
    nowMs: Date.UTC(2026, 0, 15, 10, 0, 0),
    ...overrides,
  };
}

test('10: GTC expiry clears a previous expiry with expiry 0 only when the order had one', async () => {
  const clearing = makeDeps(null, eurQuote);
  const cleared = await executeModifyPendingOrderSubmit(
    pendingParams({ initialExpiryMode: 'DAY', initialExpirySeconds: 1768435200 }) as never,
    clearing.deps,
  );
  assert.equal(cleared.ok, true);
  assert.equal(cleared.message, 'Pending order modified successfully');
  assert.equal(clearing.modifyPendingCalls.length, 1);
  const payload = clearing.modifyPendingCalls[0].payload as Record<string, unknown>;
  assert.equal(payload.time_in_force, 'GTC');
  assert.equal(payload.expiry, 0);
  assert.equal(payload.price, 1.087);
  assert.equal(payload.price_sl, 1.086);
  assert.equal(payload.price_tp, 1.089);
  assert.equal(clearing.refreshPending, 1);
  assert.deepEqual(clearing.feedbackSuccess, ['BUY']);

  // Already GTC with no expiry: no expiry fields are sent at all.
  const unchanged = makeDeps(null, eurQuote);
  const kept = await executeModifyPendingOrderSubmit(pendingParams() as never, unchanged.deps);
  assert.equal(kept.ok, true);
  const keptPayload = unchanged.modifyPendingCalls[0].payload as Record<string, unknown>;
  assert.ok(!('time_in_force' in keptPayload));
  assert.ok(!('expiry' in keptPayload));
});

test('10: DAY expiry resolves to UTC 23:59:59 and GTD requires a future timestamp', async () => {
  const nowMs = Date.UTC(2026, 0, 15, 10, 0, 0);
  const dayRec = makeDeps(null, eurQuote);
  const day = await executeModifyPendingOrderSubmit(
    pendingParams({ expiryMode: 'DAY', nowMs }) as never,
    dayRec.deps,
  );
  assert.equal(day.ok, true);
  const dayPayload = dayRec.modifyPendingCalls[0].payload as Record<string, unknown>;
  assert.equal(dayPayload.time_in_force, 'DAY');
  assert.equal(dayPayload.expiry, Math.floor(Date.UTC(2026, 0, 15, 23, 59, 59) / 1000));

  // GTD in the past (or missing) is rejected before any API call.
  for (const expiryDateMs of [nowMs - 1000, nowMs, null]) {
    const rec = makeDeps(null, eurQuote);
    const outcome = await executeModifyPendingOrderSubmit(
      pendingParams({ expiryMode: 'GTD', expiryDateMs, nowMs }) as never,
      rec.deps,
    );
    assert.equal(outcome.ok, false);
    assert.equal(outcome.error, 'Expiration must be in the future');
    assert.equal(rec.modifyPendingCalls.length, 0);
  }

  // GTD with a future Unix-seconds timestamp is accepted.
  const futureMs = nowMs + 86_400_000 + 123;
  const gtdRec = makeDeps(null, eurQuote);
  const gtd = await executeModifyPendingOrderSubmit(
    pendingParams({ expiryMode: 'GTD', expiryDateMs: futureMs, nowMs }) as never,
    gtdRec.deps,
  );
  assert.equal(gtd.ok, true);
  const gtdPayload = gtdRec.modifyPendingCalls[0].payload as Record<string, unknown>;
  assert.equal(gtdPayload.time_in_force, 'GTD');
  assert.equal(gtdPayload.expiry, Math.floor(futureMs / 1000));
});

// ---------------------------------------------------------------------------
// 11. Mini chart & market depth math + toolbar
// ---------------------------------------------------------------------------

test('11: computeTickChartScale uses a 60s window and a padded minimum range for a single sample', () => {
  const ts = 1_700_000_000_000;
  const single = computeTickChartScale([{ bid: 100, ask: 100.1, timestamp: ts }], 2);
  assert.equal(single.endTs, ts);
  assert.equal(single.startTs, ts - 60_000);
  // Minimum range = max(0.01*10, 0.10*3.2) = 0.32, then padding max(0.32*0.12, 0.01*4)=0.04.
  approx(single.span, 0.4);
  approx(single.min, 99.85);
  approx(single.max, 100.25);
  assert.ok(single.min <= 100 && single.max >= 100.1);

  const multi = computeTickChartScale(
    [
      { bid: 100, ask: 100.1, timestamp: ts },
      { bid: 101, ask: 101.1, timestamp: ts + 30_000 },
    ],
    2,
  );
  assert.equal(multi.startTs, ts);
  assert.equal(multi.endTs, ts + 30_000);
  assert.ok(multi.span > 1.1, 'observed range plus padding');
  assert.ok(multi.min < 100 && multi.max > 101.1);

  assert.deepEqual(computeTickChartScale([], 2), { min: 0, max: 0, span: 0, startTs: 0, endTs: 0 });
});

test('11: resolveChartTagPositions keeps Ask/Bid tags non-overlapping on a narrow spread', () => {
  const narrow = resolveChartTagPositions({ askY: 100, bidY: 102, plotTop: 0, plotBottom: 200, tagHeight: 20 });
  assert.ok(Math.abs(narrow.bidTagY - narrow.askTagY) >= 20 + 2, 'gap at least tagHeight + 2');
  assert.equal(narrow.bidNeedsLeader, true, 'displaced Bid tag draws a leader line');
  assert.equal(narrow.askNeedsLeader, false);

  // Near the bottom edge the Bid tag flips above the Ask tag instead of leaving the plot.
  const edge = resolveChartTagPositions({ askY: 195, bidY: 197, plotTop: 0, plotBottom: 200, tagHeight: 20 });
  assert.ok(Math.abs(edge.bidTagY - edge.askTagY) >= 20 + 2);
  assert.ok(edge.askTagY <= 190 && edge.bidTagY <= 190, 'tags stay inside the plot');

  // Well-separated tags stay put with no leaders; default tag height is 20.
  const wide = resolveChartTagPositions({ askY: 50, bidY: 150, plotTop: 0, plotBottom: 200 });
  assert.equal(wide.askTagY, 50);
  assert.equal(wide.bidTagY, 150);
  assert.equal(wide.askNeedsLeader, false);
  assert.equal(wide.bidNeedsLeader, false);
});

test('11: buildDomLadder renders 4 asks + 4 bids + spread, and collapses when digits are unknown', () => {
  const ladder = buildDomLadder({ bid: 1.0881, ask: 1.0882, digits: 5 });
  assert.equal(ladder.asks.length, 4);
  assert.equal(ladder.bids.length, 4);
  assert.equal(ladder.spreadPoints, 10);
  assert.equal(ladder.asks[3].isBest, true);
  approx(ladder.asks[3].price, 1.0882);
  assert.equal(ladder.asks[3].formattedPrice, '1.08820');
  assert.equal(ladder.bids[0].isBest, true);
  approx(ladder.bids[0].price, 1.0881);
  assert.equal(ladder.bids[0].formattedPrice, '1.08810');
  approx(ladder.asks[0].price, 1.08823, 1e-9);
  approx(ladder.bids[3].price, 1.08807, 1e-9);
  assert.ok(ladder.asks[0].intensity <= 1 && ladder.bids[0].intensity > 0);

  // Unknown digits: step collapses to 0 (all levels at best), spread unknown.
  const collapsed = buildDomLadder({ bid: 1.0881, ask: 1.0882, digits: null });
  assert.equal(collapsed.spreadPoints, null);
  assert.equal(collapsed.asks.length, 4);
  assert.ok(collapsed.asks.every((level) => level.price === 1.0882));
  assert.ok(collapsed.bids.every((level) => level.price === 1.0881));

  assert.deepEqual(buildDomLadder({ bid: 0, ask: 1.0882, digits: 5 }), {
    asks: [],
    bids: [],
    spreadPoints: null,
  });
});

test('11: executive header keeps press-in back button on left, ticket pill on right, and omits mini chart/toolbar chrome', () => {
  // Graph and chart toolbar controls are completely removed from ModifyPositionModal.tsx.
  assert.ok(!modalSource.includes('MiniTickChart'), 'modal must not import or render MiniTickChart');
  assert.ok(!modalSource.includes('fitChartButton'), 'modal must not render chart refresh button');
  for (const removedIcon of ['refresh-outline', 'layers-outline', 'pulse-outline', 'grid-outline', 'locate-outline']) {
    assert.ok(!modalSource.includes(`'${removedIcon}'`), `omits removed chart toolbar icon ${removedIcon}`);
  }

  // Header keeps a left-side back button, balanced ticket pill on right, and no cross icon.
  const headerStart = modalSource.indexOf('const headerNode');
  const headerEnd = modalSource.indexOf('return (', headerStart);
  assert.ok(headerStart >= 0 && headerEnd > headerStart, 'headerNode must be locatable');
  const headerSection = modalSource.slice(headerStart, headerEnd);
  assert.ok(headerSection.includes('name="arrow-back"'), 'header uses left-side arrow-back icon');
  assert.ok(headerSection.includes('accessibilityLabel="Back"'), 'header back button has Back accessibility label');
  assert.ok(headerSection.includes('`#${position.id}`'), 'header displays balanced ticket pill on right');
  assert.ok(!headerSection.includes('name="close"'), 'header omits right-side cross icon');
});

test('11: Dark and Light palettes match the app GDark/GLight design tokens', () => {
  const dark = getModifyPositionPalette(true);
  const light = getModifyPositionPalette(false);
  assert.equal(dark.sheetBg, GDark.bg);
  assert.equal(dark.cardBg, GDark.bgSecondary);
  assert.equal(dark.chartBg, GDark.chart.background);
  assert.equal(dark.askColor, GDark.down);
  assert.equal(dark.bidColor, GDark.up);
  assert.equal(dark.sellBtnBg, GDark.trading.sell.primary);
  assert.equal(dark.buyBtnBg, GDark.trading.buy.primary);
  assert.equal(light.sheetBg, GLight.bg);
  assert.equal(light.cardBg, GLight.glass2);
  assert.equal(light.chartBg, GLight.glass2);
  assert.equal(light.askColor, GLight.trading.sell.primary);
  assert.equal(light.bidColor, GLight.trading.buy.primary);
  assert.notEqual(dark.sheetBg, light.sheetBg);
  assert.notEqual(dark.inputBg, light.inputBg);
  assert.notEqual(dark.deltaIncText, dark.deltaDecText, 'increase (blue) and decrease (amber) differ');
  for (const [name, palette] of [['dark', dark], ['light', light]] as const) {
    for (const [key, value] of Object.entries(palette)) {
      assert.equal(typeof value, 'string', `${name}.${key} must be a string`);
      assert.ok(value.length > 0, `${name}.${key} must not be empty`);
    }
  }
});

// ---------------------------------------------------------------------------
// 12. Session safety, error scrubbing & stale position recovery
// ---------------------------------------------------------------------------

test('12: session changed before submit returns SESSION_CHANGED_ERROR with zero API calls', async () => {
  assert.equal(SESSION_CHANGED_ERROR, 'Trading session changed. Reopen the position and try again.');

  const modifyRec = makeDeps();
  modifyRec.setSessionCurrent(false);
  const modifyOutcome = await executeModifyPositionSubmit(
    {
      position: makePosition(),
      initialLevels: { sl: 0, tp: 0, comment: '' },
      volumeInput: '0.50',
      slInput: '3781.65',
      tpInput: '',
      commentInput: '',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
      hasProtectionReference: true,
    },
    modifyRec.deps,
  );
  assert.equal(modifyOutcome.error, SESSION_CHANGED_ERROR);
  assert.deepEqual(modifyRec.order, []);

  const marketRec = makeDeps();
  marketRec.setSessionCurrent(false);
  const marketOutcome = await executeMarketOrderFromDialog(
    {
      symbol: 'XAUUSD',
      clickedSide: 'BUY',
      volumeInput: '0.25',
      slInput: '',
      tpInput: '',
      commentInput: '',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
    },
    marketRec.deps,
  );
  assert.equal(marketOutcome.error, SESSION_CHANGED_ERROR);
  assert.deepEqual(marketRec.order, []);

  const closeRec = makeDeps();
  closeRec.setSessionCurrent(false);
  const closeOutcome = await executeClosePositionSubmit(
    { position: makePosition(), volumeInput: '1.00', volumeConstraints: makeConstraints() },
    closeRec.deps,
  );
  assert.equal(closeOutcome.error, SESSION_CHANGED_ERROR);
  assert.deepEqual(closeRec.order, []);

  const pendingRec = makeDeps(null, eurQuote);
  pendingRec.setSessionCurrent(false);
  const pendingOutcome = await executeModifyPendingOrderSubmit(pendingParams() as never, pendingRec.deps);
  assert.equal(pendingOutcome.error, SESSION_CHANGED_ERROR);
  assert.deepEqual(pendingRec.order, []);
});

test('12: session changed mid-flight returns ignoredStaleSession with zero local mutations', async () => {
  // Step 1 resolves after the session flips: no patch, no refresh, no feedback.
  let current = true;
  const step1Rec = makeDeps({
    modifyPosition: async () => {
      current = false;
    },
    isSessionCurrent: () => current,
  });
  const step1 = await executeModifyPositionSubmit(
    {
      position: makePosition(),
      initialLevels: { sl: 0, tp: 0, comment: '' },
      volumeInput: '1.00',
      slInput: '3781.65',
      tpInput: '',
      commentInput: '',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
      hasProtectionReference: true,
    },
    step1Rec.deps,
  );
  assert.equal(step1.ok, false);
  assert.equal(step1.ignoredStaleSession, true);
  assert.equal(step1.error, undefined);
  assert.equal(step1Rec.patchCalls.length, 0);
  assert.equal(step1Rec.refreshPositions, 0);
  assert.equal(step1Rec.feedbackSuccess.length, 0);

  // Close resolves after the session flips: no commit/tombstone/refresh.
  let closeCurrent = true;
  const closeRec = makeDeps({
    closePosition: async () => {
      closeCurrent = false;
    },
    isSessionCurrent: () => closeCurrent,
  });
  const closeOutcome = await executeClosePositionSubmit(
    { position: makePosition(), volumeInput: '0.50', volumeConstraints: makeConstraints() },
    closeRec.deps,
  );
  assert.equal(closeOutcome.ignoredStaleSession, true);
  assert.equal(closeRec.commitPartialCalls.length, 0);
  assert.equal(closeRec.tombstoneCalls.length, 0);
  assert.equal(closeRec.refreshPositions, 0);
  assert.equal(closeRec.refreshHistory, 0);
  assert.equal(closeRec.feedbackSuccess.length, 0);

  // Growth order resolves after the flip: no feedback or refreshes.
  let growCurrent = true;
  const growRec = makeDeps({
    placeMarketOrder: async () => {
      growCurrent = false;
    },
    isSessionCurrent: () => growCurrent,
  });
  const growOutcome = await executeModifyPositionSubmit(
    {
      position: makePosition({ volume: 1, sl: 3781.65, tp: 3783.65 }),
      initialLevels: { sl: 3781.65, tp: 3783.65, comment: '' },
      volumeInput: '1.30',
      slInput: '3781.65',
      tpInput: '3783.65',
      commentInput: '',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
      hasProtectionReference: true,
    },
    growRec.deps,
  );
  assert.equal(growOutcome.ignoredStaleSession, true);
  assert.equal(growRec.feedbackSuccess.length, 0);
  assert.equal(growRec.refreshPositions, 0);
  assert.equal(growRec.refreshHistory, 0);
});

test('12: 409 POSITION_ALREADY_CLOSED preserves every close_reason label and verbatim close_price', () => {
  for (const [reason, label] of Object.entries(CLOSE_REASON_LABELS)) {
    const refusal = parseStalePositionRefusal(
      { status: 409, data: { error: 'POSITION_ALREADY_CLOSED', close_reason: reason, close_price: '3780.50' } },
      123,
    );
    assert.notEqual(refusal, null, `reason ${reason} must classify`);
    assert.equal(refusal?.kind, 'already_closed');
    assert.equal(refusal?.shouldTombstone, true);
    assert.equal(refusal?.message, `Position 123 already closed (${label}) at 3780.50`);
    assert.equal(refusal?.closePrice, '3780.50', 'close_price preserved verbatim');
    assert.equal(refusal?.closeReason, reason);
  }
  assert.equal(Object.keys(CLOSE_REASON_LABELS).length, 7);

  const bare = parseStalePositionRefusal(
    { status: 409, data: { error: 'POSITION_ALREADY_CLOSED' } },
    123,
  );
  assert.equal(bare?.message, 'Position 123 is already closed');
  assert.equal(parseStalePositionRefusal(new Error('boom'), 123), null);
});

test('12: stale refusal during close tombstones (409) or removes without tombstone (404), both refresh', async () => {
  const conflict = {
    status: 409,
    data: { error: 'POSITION_ALREADY_CLOSED', close_reason: 'sl', close_price: '3780.50' },
  };
  const conflictRec = makeDeps({
    closePosition: async () => {
      throw conflict;
    },
  });
  const conflictOutcome = await executeClosePositionSubmit(
    { position: makePosition(), volumeInput: '1.00', volumeConstraints: makeConstraints() },
    conflictRec.deps,
  );
  assert.equal(conflictOutcome.ok, false);
  assert.equal(conflictOutcome.error, 'Position 123 already closed (SL) at 3780.50');
  assert.deepEqual(conflictRec.tombstoneCalls, [123]);
  assert.equal(conflictRec.removeCalls.length, 0);
  assert.equal(conflictRec.refreshPositions, 1);

  const notFoundRec = makeDeps({
    closePosition: async () => {
      throw { status: 404, data: { error: 'NOT_FOUND' } };
    },
  });
  const notFoundOutcome = await executeClosePositionSubmit(
    { position: makePosition(), volumeInput: '1.00', volumeConstraints: makeConstraints() },
    notFoundRec.deps,
  );
  assert.equal(notFoundOutcome.error, 'Position 123 is no longer open');
  assert.deepEqual(notFoundRec.removeCalls, [123]);
  assert.equal(notFoundRec.tombstoneCalls.length, 0, '404 removes without tombstoning');
  assert.equal(notFoundRec.refreshPositions, 1);

  // Direct apply: 404 removal path + background refresh, message returned verbatim.
  const refusal = parseStalePositionRefusal({ status: 404, data: { error: 'NOT_FOUND' } }, 123);
  assert.equal(refusal?.kind, 'not_found');
  assert.equal(refusal?.shouldTombstone, false);
  let removed = 0;
  let tombstoned = 0;
  let refreshed = 0;
  const message = applyStalePositionRefusal(refusal as NonNullable<typeof refusal>, {
    tombstoneAndRemove: () => {
      tombstoned += 1;
    },
    removeOnly: () => {
      removed += 1;
    },
    refreshPositions: () => {
      refreshed += 1;
    },
  });
  assert.equal(message, 'Position 123 is no longer open');
  assert.equal(removed, 1);
  assert.equal(tombstoned, 0);
  assert.equal(refreshed, 1);
});

test('12: INVALID_STOPS protection refusal pinpoints the offending level against the live quote', () => {
  assert.equal(isProtectionRefusalError({ data: { error: 'INVALID_STOPS' } }), true);
  assert.equal(isProtectionRefusalError({ data: { retcode: 10016 } }), true);
  assert.equal(isProtectionRefusalError({ data: { error: 'PROTECTION_VIOLATION' } }), true);
  assert.equal(isProtectionRefusalError({ data: { error: 'INSUFFICIENT_MARGIN' } }), false);

  const checkViolation = (role: 'SL' | 'TP', price: number) =>
    protectionLevelViolation({ side: 'BUY', role, price, liveQuote: xauQuote, digits: 2 });

  // SL is the offender (above Bid): pinpointed first.
  assert.equal(
    resolveProtectionRefusalMessage({
      error: { data: { error: 'INVALID_STOPS' } },
      slVal: 3900,
      tpVal: 3900,
      hasFreshQuote: true,
      checkViolation,
    }),
    'SL 3,900.00 must be below Bid 3,782.65',
  );
  // SL fine, TP is the offender (below Bid): pinpointed second.
  assert.equal(
    resolveProtectionRefusalMessage({
      error: { data: { error: 'INVALID_STOPS' } },
      slVal: 3781.65,
      tpVal: 3780,
      hasFreshQuote: true,
      checkViolation,
    }),
    'TP 3,780.00 must be above Bid 3,782.65',
  );
  // No violation against the fresh quote (or no fresh quote): generic mapped message.
  const generic = 'Invalid Stop Loss or Take Profit distance from the market price. Adjust your levels and try again.';
  assert.equal(
    resolveProtectionRefusalMessage({
      error: { data: { error: 'INVALID_STOPS' } },
      slVal: 3781.65,
      tpVal: 3783.65,
      hasFreshQuote: true,
      checkViolation,
    }),
    generic,
  );
  assert.equal(
    resolveProtectionRefusalMessage({
      error: { data: { error: 'INVALID_STOPS' } },
      slVal: 3900,
      tpVal: 3900,
      hasFreshQuote: false,
      checkViolation,
    }),
    generic,
  );
  assert.equal(
    formatOrderError({ data: { code: 'INSUFFICIENT_MARGIN' } }),
    'Insufficient margin. You do not have enough funds to open this position.',
  );
  assert.equal(extractErrorCode({ data: { retcode: 10036 } }), 'POSITION_ALREADY_CLOSED');
  assert.equal(extractErrorStatus({ status: 409 }), 409);
});

test('12: scrubSensitiveErrorText and formatOrderError strip secrets, URLs, hosts and stack traces', () => {
  const dirty =
    'Failed https://broker.example.com:8443/api/orders?token=topsecret123&api_key=key999 ' +
    'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature host 192.168.1.10:18404 password=hunter2\n' +
    '    at Object.<anonymous> (/app/file.js:10:5)';
  const cleaned = scrubSensitiveErrorText(dirty);
  for (const secret of [
    'https://',
    'broker.example',
    '8443',
    'topsecret123',
    'token=',
    'key999',
    'api_key=',
    'Bearer',
    'eyJhbGciOiJIUzI1NiJ9',
    '192.168.1.10',
    ':18404',
    'hunter2',
    'password=',
    'at Object',
    'file.js',
  ]) {
    assert.ok(!cleaned.includes(secret), `scrubbed text must not contain ${secret}: "${cleaned}"`);
  }
  assert.ok(cleaned.includes('Failed'), 'the readable part of the message survives');
  assert.ok(!cleaned.includes('\n'));

  // formatOrderError scrubs unknown server messages the same way.
  const formatted = formatOrderError({
    data: { message: 'Order failed at https://internal.example:9000/x?token=abc123 see stack\n at fn (a.js:1:1)' },
  });
  assert.ok(!formatted.includes('internal.example'));
  assert.ok(!formatted.includes('abc123'));
  assert.ok(!formatted.includes('at fn'));
  assert.equal(formatOrderError(null), 'Order request failed. Please try again.');
  assert.equal(formatOrderError({ data: { code: 'MARKET_CLOSED' } }), 'Market is closed. Please try again when trading reopens.');
});

test('12: stale 409 during step-1 modify aborts volume changes and tombstones locally', async () => {
  const rec = makeDeps({
    modifyPosition: async () => {
      throw {
        status: 409,
        data: { error: 'POSITION_ALREADY_CLOSED', close_reason: 'manual', close_price: '3781.00' },
      };
    },
  });
  const outcome = await executeModifyPositionSubmit(
    {
      position: makePosition(),
      initialLevels: { sl: 0, tp: 0, comment: '' },
      volumeInput: '0.50',
      slInput: '3781.65',
      tpInput: '',
      commentInput: '',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
      hasProtectionReference: true,
    },
    rec.deps,
  );
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error, 'Position 123 already closed (closed manually) at 3781.00');
  assert.deepEqual(rec.tombstoneCalls, [123]);
  assert.equal(rec.closeCalls.length, 0, 'volume untouched after a stale step-1 refusal');
  assert.equal(rec.refreshPositions, 1);
});

// ---------------------------------------------------------------------------
// 13. Volume setting & submission regressions (canonical SL/TP, commas, empty)
// ---------------------------------------------------------------------------

test('13: runtime deps send only canonical sl/tp to placeMarketOrderApi, never both name families', () => {
  const start = runtimeDepsSource.indexOf('placeMarketOrder: async');
  const end = runtimeDepsSource.indexOf('modifyPendingOrder: async', start);
  assert.ok(start >= 0 && end > start, 'placeMarketOrder adapter must be locatable');
  const slice = runtimeDepsSource.slice(start, end);

  // Only the canonical names are sent, taken from the payload protection values.
  assert.ok(slice.includes('{ sl: payload.price_sl }'), 'adapter sends canonical sl only');
  assert.ok(slice.includes('{ tp: payload.price_tp }'), 'adapter sends canonical tp only');
  // The older names must never appear as sent keys alongside the canonical ones;
  // sending both families is rejected by the market-order API with HTTP 400.
  assert.ok(!slice.includes('price_sl: payload'), 'adapter must not send the older SL key');
  assert.ok(!slice.includes('price_tp: payload'), 'adapter must not send the older TP key');
});

test('13: runtime deps pass a volume/stateVersion baseline for partial close only', () => {
  const start = runtimeDepsSource.indexOf('closePosition: async');
  const end = runtimeDepsSource.indexOf('placeMarketOrder: async', start);
  assert.ok(start >= 0 && end > start, 'closePosition adapter must be locatable');
  const slice = runtimeDepsSource.slice(start, end);

  assert.ok(slice.includes('usePositionsState.getState()'), 'baseline comes from the positions store');
  assert.ok(slice.includes('volume: current.volume'), 'baseline carries the current volume');
  assert.ok(slice.includes('stateVersion'), 'baseline carries the state version');
  assert.ok(
    slice.includes('closePositionPartial(ticketId, partialVolume, baseline)'),
    'partial close receives the baseline as the third argument',
  );
  assert.ok(slice.includes('partialVolume === undefined'), 'full close path stays separate');
});

test('13: comma decimal separator is normalized in sanitize, validate and normalize helpers', () => {
  assert.equal(sanitizeVolumeDraft('0,25'), '0.25');
  assert.equal(sanitizeVolumeDraft('0,5'), '0.5');
  assert.equal(sanitizeVolumeDraft('1.5'), '1.5');
  assert.equal(sanitizeVolumeDraft('1,2,3'), null, 'two separators stay invalid');
  assert.equal(sanitizeVolumeDraft('abc'), null);

  const constraints = makeConstraints();
  // Modify validation accepts a comma-typed decrease and increase.
  assert.equal(validateModifyVolume('0,50', 1, constraints), null);
  assert.equal(validateModifyVolume('1,30', 1, constraints), null);
  // Close validation accepts a comma-typed partial close and rejects over-close.
  assert.equal(validateCloseVolume('0,50', 1, constraints), null);
  assert.equal(
    validateCloseVolume('1,50', 1, constraints),
    'Close volume cannot exceed position volume (1.00)',
  );
  // Empty text is invalid, never silently parsed as zero.
  assert.equal(validateModifyVolume('', 1, constraints), 'Volume must be greater than zero');
  assert.equal(validateCloseVolume('', 1, constraints), 'Close volume must be greater than zero');

  // Normalizing a comma draft lands on the snapped dotted value; empty falls back.
  assert.deepEqual(normalizeTradeVolumeInput('0,25', 1, constraints, false), {
    value: 0.25,
    formatted: '0.25',
  });
  assert.deepEqual(normalizeTradeVolumeInput('', 1, constraints, false), {
    value: 1,
    formatted: '1.00',
  });
});

test('13: resolveTradeVolumeConstraints ignores a zero position step and keeps sub-0.01 precision', () => {
  // A zero position step falls through to a valid catalog step.
  const withCatalog = resolveTradeVolumeConstraints({
    positionVolume: 1,
    isCloseMode: false,
    positionVolumeStep: 0,
    catalogVolumeStep: 0.05,
    catalogMinVolume: null,
    catalogMaxVolume: null,
  });
  assert.equal(withCatalog.step, 0.05);

  // No positive step anywhere defaults to 0.01 for a normal-precision position.
  const defaulted = resolveTradeVolumeConstraints({
    positionVolume: 1,
    isCloseMode: false,
    positionVolumeStep: 0,
    catalogVolumeStep: null,
    catalogMinVolume: null,
    catalogMaxVolume: null,
  });
  assert.equal(defaulted.step, 0.01);

  // A sub-0.01 position keeps its own precision when no step metadata exists.
  const subCent = resolveTradeVolumeConstraints({
    positionVolume: 0.005,
    isCloseMode: false,
    positionVolumeStep: null,
    catalogVolumeStep: null,
    catalogMinVolume: null,
    catalogMaxVolume: null,
  });
  assert.equal(subCent.step, 0.001);
  assert.equal(subCent.precision, 3);
  assert.equal(formatTradeVolume(0.005, subCent.precision), '0.005');

  // An explicit catalog step still wins over the precision-derived fallback.
  const catalogWins = resolveTradeVolumeConstraints({
    positionVolume: 0.005,
    isCloseMode: false,
    positionVolumeStep: 0,
    catalogVolumeStep: 0.01,
    catalogMinVolume: null,
    catalogMaxVolume: null,
  });
  assert.equal(catalogWins.step, 0.01);
});

test('13: empty volume input parses as NaN so stepping and dirty checks fall back to position volume', () => {
  // The modal parses an empty (or comma-normalized) draft with a NaN guard.
  assert.ok(
    modalSource.includes("const trimmedVolumeInput = volumeInput.trim().replace(/,/g, '.');"),
    'modal normalizes commas before parsing the volume draft',
  );
  assert.ok(
    modalSource.includes("trimmedVolumeInput === '' ? Number.NaN : Number(trimmedVolumeInput)"),
    'empty volume draft parses as NaN, not zero',
  );

  // Stepping starts from the position volume whenever the draft is not a positive number.
  const stepStart = modalSource.indexOf('const handleVolumeStep');
  const stepEnd = modalSource.indexOf('const handleStepProtection', stepStart);
  assert.ok(stepStart >= 0 && stepEnd > stepStart, 'handleVolumeStep must be locatable');
  const stepSlice = modalSource.slice(stepStart, stepEnd);
  assert.ok(
    stepSlice.includes('Number.isFinite(parsedVolume) && parsedVolume > 0 ? parsedVolume : position.volume'),
    'stepping falls back to position.volume for empty input',
  );
  // The fallback steps from the real position volume (1.00 -> 1.01), never from zero.
  assert.equal(stepTradeVolume(1, 1, makeConstraints(), false), 1.01);

  // Both dirty checks require a finite parsed volume before comparing.
  const dirtyGuard = 'Number.isFinite(parsedVolume) && Math.abs(parsedVolume - position.volume) > 1e-8';
  assert.equal(modalSource.split(dirtyGuard).length - 1, 2, 'close and modify dirty checks are both guarded');

  // Mode switching parses the draft with the same empty guard.
  const switchStart = modalSource.indexOf('const switchDialogMode');
  const switchEnd = modalSource.indexOf('const handleVolumeChange', switchStart);
  assert.ok(switchStart >= 0 && switchEnd > switchStart, 'switchDialogMode must be locatable');
  assert.ok(
    modalSource.slice(switchStart, switchEnd).includes("trimmed === '' ? Number.NaN : Number(trimmed)"),
    'mode switch treats an empty draft as NaN',
  );

  // A zero catalog min/max never shadows a positive position min/max (both call sites).
  const minGuard = '(catalogMeta?.minVolume && catalogMeta.minVolume > 0 ? catalogMeta.minVolume : position.minVolume)';
  const maxGuard = '(catalogMeta?.maxVolume && catalogMeta.maxVolume > 0 ? catalogMeta.maxVolume : position.maxVolume)';
  assert.equal(modalSource.split(minGuard).length - 1, 2, 'min volume guard at both constraint call sites');
  assert.equal(modalSource.split(maxGuard).length - 1, 2, 'max volume guard at both constraint call sites');
});

test('13: volume input commits on Done, selects on focus, and steppers have hit slop', () => {
  assert.ok(formSource.includes('editable={!volumeReadOnly && !isSubmitting}'), 'volume input locks while submitting');
  assert.ok(formSource.includes('returnKeyType="done"'), 'volume input shows a Done key');
  assert.ok(formSource.includes('selectTextOnFocus'), 'tapping volume selects the lot for fast replacement');
  assert.ok(formSource.includes('autoCorrect={false}'), 'volume input disables autocorrect');
  assert.ok(formSource.includes('spellCheck={false}'), 'volume input disables spellcheck');
  assert.ok(formSource.includes('onSubmitEditing={onVolumeBlur}'), 'Done commits and snaps the volume draft');
  assert.ok(
    formSource.split('hitSlop={4}').length - 1 >= 2,
    'both volume steppers carry hitSlop={4}',
  );
});

// ---------------------------------------------------------------------------
// 14. Live-price SL/TP preview and edit-on-demand
// ---------------------------------------------------------------------------

test('14: liveReferencePrice comes from live Bid for BUY and live Ask for SELL, formatted with displayDigits', () => {
  const start = modalSource.indexOf('const rawLiveReferencePrice');
  const end = modalSource.indexOf('const tickSize', start);
  assert.ok(start >= 0 && end > start, 'rawLiveReferencePrice must be locatable');
  const slice = modalSource.slice(start, end);

  assert.ok(slice.includes("position.side === 'BUY'"), 'BUY branch locatable');
  assert.ok(slice.includes('(effectiveQuoteSnap?.bid ?? 0)'), 'BUY uses the live Bid');
  assert.ok(slice.includes('(effectiveQuoteSnap?.ask ?? 0)'), 'SELL uses the live Ask');
  assert.ok(slice.includes('const liveReferencePrice ='), 'liveReferencePrice is computed from the raw live price');
  assert.ok(slice.includes('rawLiveReferencePrice > 0'), 'a non-positive live price becomes null');
  // The displayed preview is formatted with the broker display digits, never raw.
  assert.ok(
    modalSource.includes('formatPriceWithDigits(slLivePrice, displayDigits)'),
    'SL live preview is formatted with displayDigits',
  );
  assert.ok(
    modalSource.includes('formatPriceWithDigits(tpLivePrice, displayDigits)'),
    'TP live preview is formatted with displayDigits',
  );
});

test('14: untouched live previews stay empty for validation and submission', () => {
  assert.ok(
    modalSource.includes("const slSubmittedInput = isSlLivePreview ? '' : slInput;"),
    'an untouched SL live preview submits empty',
  );
  assert.ok(
    modalSource.includes("const tpSubmittedInput = isTpLivePreview ? '' : tpInput;"),
    'an untouched TP live preview submits empty',
  );
  // Parsed values come from the submitted (empty) inputs, not the preview text.
  assert.ok(modalSource.includes('const parsedSl = parseProtectionInput(slSubmittedInput).value;'));
  assert.ok(modalSource.includes('const parsedTp = parseProtectionInput(tpSubmittedInput).value;'));

  // Protection validation reads the submitted inputs in both branches.
  const valStart = modalSource.indexOf('const slViolation');
  const valEnd = modalSource.indexOf('const pendingPriceViolation', valStart);
  assert.ok(valStart >= 0 && valEnd > valStart, 'protection validation must be locatable');
  const valSlice = modalSource.slice(valStart, valEnd);
  assert.equal(
    valSlice.split('rawInput: slSubmittedInput').length - 1,
    2,
    'SL validation (pending + position) uses the submitted input',
  );
  assert.equal(
    valSlice.split('rawInput: tpSubmittedInput').length - 1,
    2,
    'TP validation (pending + position) uses the submitted input',
  );

  // Modify submits pass the submitted inputs to both submit executors.
  const submitStart = modalSource.indexOf('const handleSubmitModify');
  const submitEnd = modalSource.indexOf('const handleSubmitClose', submitStart);
  assert.ok(submitStart >= 0 && submitEnd > submitStart, 'handleSubmitModify must be locatable');
  const submitSlice = modalSource.slice(submitStart, submitEnd);
  assert.ok(submitSlice.includes('executeModifyPendingOrderSubmit'), 'pending modify submit is wired');
  assert.ok(submitSlice.includes('executeModifyPositionSubmit'), 'position modify submit is wired');
  assert.equal(
    submitSlice.split('slInput: slSubmittedInput').length - 1,
    2,
    'both modify submits send the submitted SL input',
  );
  assert.equal(
    submitSlice.split('tpInput: tpSubmittedInput').length - 1,
    2,
    'both modify submits send the submitted TP input',
  );

  // Market orders from the dialog send the submitted inputs too.
  const marketStart = modalSource.indexOf('const handleMarketOrder');
  const marketEnd = modalSource.indexOf('const symbolDisplayText', marketStart);
  assert.ok(marketStart >= 0 && marketEnd > marketStart, 'handleMarketOrder must be locatable');
  const marketSlice = modalSource.slice(marketStart, marketEnd);
  assert.ok(marketSlice.includes('executeMarketOrderFromDialog'), 'market order submit is wired');
  assert.ok(marketSlice.includes('slInput: slSubmittedInput'), 'market order sends the submitted SL input');
  assert.ok(marketSlice.includes('tpInput: tpSubmittedInput'), 'market order sends the submitted TP input');
});

test('14: handleStepProtection starts from displayedCurrent and commits into the draft', () => {
  const start = modalSource.indexOf('const handleStepProtection');
  const end = modalSource.indexOf('const handleSlPointsChange', start);
  assert.ok(start >= 0 && end > start, 'handleStepProtection must be locatable');
  const slice = modalSource.slice(start, end);

  // Stepping starts from the displayed value, which is the live price while live-previewing.
  assert.ok(
    slice.includes("const displayedCurrent = parseProtectionInput(role === 'SL' ? slInput : tpInput).value;"),
    'stepping starts from the displayed (live-preview) price',
  );
  assert.ok(
    slice.includes("const setter = role === 'SL' ? setSlDraft : setTpDraft;"),
    'stepping commits into slDraft/tpDraft',
  );
  assert.ok(
    slice.includes('setter(formatPriceWithDigits(fallback, displayDigits));'),
    'stepping an empty level seeds the draft from the live reference price',
  );
  assert.ok(
    slice.includes('setter(formatPriceWithDigits(nextPrice, displayDigits));'),
    'stepping writes the nudged price into the draft',
  );
});

test('14: SL/TP edits normalize commas to dots and clearing an unset level resumes the live price', () => {
  assert.ok(
    modalSource.includes("setSlDraft(text.replace(/,/g, '.'));"),
    'SL change normalizes a comma decimal separator to a dot',
  );
  assert.ok(
    modalSource.includes("setTpDraft(text.replace(/,/g, '.'));"),
    'TP change normalizes a comma decimal separator to a dot',
  );
  // Clearing an unset open-position level resets the draft to null (live price
  // resumes); clearing a saved level sets the empty string instead.
  assert.ok(
    modalSource.includes("setSlDraft(kind === 'position' && position.sl === 0 ? null : '');"),
    'clearing unset SL resets the draft to null; saved SL clears to empty',
  );
  assert.ok(
    modalSource.includes("setTpDraft(kind === 'position' && position.tp === 0 ? null : '');"),
    'clearing unset TP resets the draft to null; saved TP clears to empty',
  );
  // Empty-on-blur does the same reset for unset open-position levels.
  assert.ok(
    modalSource.includes("if (!focused && kind === 'position' && position.sl === 0 && slDraft !== null && slDraft.trim() === '') {"),
    'empty SL on blur resumes the live price',
  );
  assert.ok(
    modalSource.includes("if (!focused && kind === 'position' && position.tp === 0 && tpDraft !== null && tpDraft.trim() === '') {"),
    'empty TP on blur resumes the live price',
  );
  assert.ok(modalSource.includes('setSlDraft(null);'), 'empty SL blur resets the draft to null');
  assert.ok(modalSource.includes('setTpDraft(null);'), 'empty TP blur resets the draft to null');
});

test('14: form accepts live-preview flags, hides clear during preview, and styles unfocused preview with meta text', () => {
  assert.ok(formSource.includes('slIsLivePreview?: boolean;'), 'form accepts the SL live-preview flag');
  assert.ok(formSource.includes('tpIsLivePreview?: boolean;'), 'form accepts the TP live-preview flag');
  assert.ok(formSource.includes('slIsLivePreview = false,'), 'SL live-preview flag defaults off');
  assert.ok(formSource.includes('tpIsLivePreview = false,'), 'TP live-preview flag defaults off');
  assert.ok(modalSource.includes('slIsLivePreview={isSlLivePreview}'), 'modal passes the SL live-preview flag');
  assert.ok(modalSource.includes('tpIsLivePreview={isTpLivePreview}'), 'modal passes the TP live-preview flag');

  // The clear (×) button is hidden while the untouched live price is showing.
  assert.ok(
    formSource.includes('slInput.length > 0 && !slIsLivePreview'),
    'SL clear button is hidden during live preview',
  );
  assert.ok(
    formSource.includes('tpInput.length > 0 && !tpIsLivePreview'),
    'TP clear button is hidden during live preview',
  );

  // An unfocused live preview is styled as muted meta text, not as typed input.
  assert.ok(
    formSource.includes("slIsLivePreview && focusedField !== 'sl' ? palette.metaText : palette.inputText"),
    'unfocused SL live preview uses palette.metaText',
  );
  assert.ok(
    formSource.includes("tpIsLivePreview && focusedField !== 'tp' ? palette.metaText : palette.inputText"),
    'unfocused TP live preview uses palette.metaText',
  );
});

test('14: SL/TP inputs select on focus, commit on Done, and steppers carry hit slop (zero Note or points inputs)', () => {
  const start = formSource.indexOf('Side-by-side Stop Loss');
  const end = formSource.indexOf('Live two-sided Bid / Ask', start);
  assert.ok(start >= 0 && end > start, 'SL/TP section of the form must be locatable');
  const slice = formSource.slice(start, end);

  for (const needle of ['selectTextOnFocus', 'returnKeyType="done"', 'autoCorrect={false}', 'spellCheck={false}']) {
    assert.ok(slice.includes(needle), `SL/TP inputs provide ${needle}`);
    assert.ok(
      slice.split(needle).length - 1 >= 2,
      `both SL and TP inputs provide ${needle}`,
    );
  }
  assert.ok(
    slice.split('hitSlop={4}').length - 1 >= 4,
    'all four SL/TP steppers carry hitSlop={4}',
  );

  // Minimalist contract: Note (Comment) row and points offset sub-inputs are omitted from UI.
  assert.ok(!formSource.includes('Optional order note'), 'Note input must not be rendered');
  assert.ok(!formSource.includes('accessibilityLabel="Comment"'), 'Comment input must not be rendered');
  assert.ok(!formSource.includes('accessibilityLabel="Stop Loss points"'), 'SL points input must not be rendered');
  assert.ok(!formSource.includes('accessibilityLabel="Take Profit points"'), 'TP points input must not be rendered');

  // PositionContextStrip and LiveQuoteStrip omit pts readouts.
  const heroSource = readFileSync(path.join(featureDir, 'PositionContextStrip.tsx'), 'utf8');
  const quoteStripSource = readFileSync(path.join(featureDir, 'LiveQuoteStrip.tsx'), 'utf8');
  assert.ok(!heroSource.includes('pts'), 'PositionContextStrip must not display pts delta');
  assert.ok(!quoteStripSource.includes('pts'), 'LiveQuoteStrip must not display pts spread');
});

// ---------------------------------------------------------------------------
// 15. Responsive phone layout: pinned action dock and safe-area clearance
// ---------------------------------------------------------------------------

// Loads the pure layout helper by evaluating its source slice. Importing the
// modal module directly would pull in React Native, which plain Node cannot load.
function loadPhoneLayoutHelper(): (
  windowHeight: number,
  topInset: number,
  bottomInset: number,
) => {
  usableHeight: number;
  isCompactPhone: boolean;
  isVeryShortPhone: boolean;
  chartHeight: number;
  footerBottomPadding: number;
} {
  const start = modalSource.indexOf('export function computeModifyPositionPhoneLayout');
  assert.ok(start >= 0, 'computeModifyPositionPhoneLayout must be exported from the modal');
  const end = modalSource.indexOf('\n}\n', start);
  assert.ok(end > start, 'computeModifyPositionPhoneLayout body must be locatable');
  const slice = modalSource
    .slice(start, end + 3)
    .replace('export function', 'function')
    .replace(/: number/g, '');
  const factory = new Function(`${slice}\nreturn computeModifyPositionPhoneLayout;`) as () => ReturnType<
    typeof loadPhoneLayoutHelper
  >;
  return factory();
}

test('15: computeModifyPositionPhoneLayout keeps chart and footer safe on every phone size', () => {
  const compute = loadPhoneLayoutHelper();

  const devices = [
    { name: 'compact Android 640dp with 48dp nav bar', height: 640, top: 24, bottom: 48 },
    { name: 'iPhone SE 667pt', height: 667, top: 20, bottom: 0 },
    { name: 'standard Android 780dp with gesture bar', height: 780, top: 24, bottom: 24 },
    { name: 'iPhone 15 852pt with home indicator', height: 852, top: 47, bottom: 34 },
    { name: 'large Pro Max 932pt with home indicator', height: 932, top: 47, bottom: 34 },
  ] as const;

  for (const device of devices) {
    const layout = compute(device.height, device.top, device.bottom);
    assert.ok(layout.chartHeight <= 248, `${device.name}: chartHeight ${layout.chartHeight} must be <= 248`);
    assert.ok(layout.chartHeight >= 124, `${device.name}: chartHeight ${layout.chartHeight} must be >= 124`);
    assert.ok(
      layout.footerBottomPadding >= device.bottom,
      `${device.name}: footerBottomPadding ${layout.footerBottomPadding} must clear bottom inset ${device.bottom}`,
    );
    assert.ok(Number.isInteger(layout.chartHeight), `${device.name}: chartHeight is a whole number`);
  }

  // Short phones use the compact tier and the smallest chart.
  const smallAndroid = compute(640, 24, 48);
  assert.equal(smallAndroid.usableHeight, 568);
  assert.equal(smallAndroid.isCompactPhone, true);
  assert.equal(smallAndroid.isVeryShortPhone, true);
  assert.equal(smallAndroid.chartHeight, 124);
  assert.equal(smallAndroid.footerBottomPadding, 48);

  const iphoneSe = compute(667, 20, 0);
  assert.equal(iphoneSe.usableHeight, 647);
  assert.equal(iphoneSe.isCompactPhone, true);
  assert.equal(iphoneSe.isVeryShortPhone, true);
  assert.equal(iphoneSe.chartHeight, 171);
  assert.equal(iphoneSe.footerBottomPadding, 10);

  const standardAndroid = compute(780, 24, 24);
  assert.equal(standardAndroid.usableHeight, 732);
  assert.equal(standardAndroid.isCompactPhone, true);
  assert.equal(standardAndroid.isVeryShortPhone, false);
  assert.equal(standardAndroid.chartHeight, 220);
  assert.equal(standardAndroid.footerBottomPadding, 24);

  // Large phones leave the compact tier and cap the chart at the old maximum.
  const iphone15 = compute(852, 47, 34);
  assert.equal(iphone15.usableHeight, 771);
  assert.equal(iphone15.isCompactPhone, false);
  assert.equal(iphone15.chartHeight, 248);
  assert.equal(iphone15.footerBottomPadding, 34);

  const proMax = compute(932, 47, 34);
  assert.equal(proMax.usableHeight, 851);
  assert.equal(proMax.isCompactPhone, false);
  assert.equal(proMax.chartHeight, 248);
  assert.ok(proMax.footerBottomPadding >= 34);
});

test('15: phone layout elevates the action dock inline below live Bid/Ask with clean default Modify label and safe-area clearance', () => {
  // The action dock renders inline directly below live Bid/Ask inside ModifyPositionForm
  // on both phones and tablets (no bottom-pinned phoneFooterDock gap).
  const phoneBodyStart = modalSource.indexOf('styles.phoneBody');
  assert.ok(phoneBodyStart >= 0, 'phone body wrapper must exist');
  const phoneSection = modalSource.slice(phoneBodyStart);
  assert.ok(!phoneSection.includes('styles.phoneFooterDock'), 'bottom-pinned phoneFooterDock must be removed');
  assert.ok(
    phoneSection.includes('Math.max(phoneLayout.footerBottomPadding, 20)'),
    'phone ScrollView must clear safe-area bottom inset',
  );
  assert.ok(modalSource.includes('hideActionDock={false}'), 'inline action dock stays visible on phones and tablets');
  assert.ok(modalSource.includes('compact={phoneLayout.isCompactPhone}'), 'compact tier reaches form and dock');

  // Inside the form, ModifyPositionActionDock renders immediately after quoteStripNode.
  const quoteAt = formSource.indexOf('{quoteStripNode ? <View>{quoteStripNode}</View> : null}');
  const dockAt = formSource.indexOf('<ModifyPositionActionDock', quoteAt);
  assert.ok(quoteAt >= 0 && dockAt > quoteAt, 'action dock must sit directly below quoteStripNode');
  assert.ok(formSource.includes('export const ModifyPositionActionDock'), 'form exports the reusable dock');
  assert.ok(formSource.includes('hideActionDock?: boolean;'), 'form accepts hideActionDock');
  assert.ok(formSource.includes('compact?: boolean;'), 'form and dock accept compact');

  // Button label contract: clean "Modify" by default when untouched; details only on edit or partial close.
  const labelStart = modalSource.indexOf('const isPartialClose');
  const labelEnd = modalSource.indexOf('const formNode', labelStart);
  assert.ok(labelStart >= 0 && labelEnd > labelStart, 'button label computation must be locatable');
  const labelSlice = modalSource.slice(labelStart, labelEnd);
  assert.ok(labelSlice.includes("const modifyButtonLabel = !isDirty\n    ? 'Modify'"), 'default Modify label when not dirty');
  assert.ok(labelSlice.includes('Partial Close #${position.id}'), 'partial close reveals details on button');
  assert.ok(labelSlice.includes("? `Partial Close #${position.id} · ${displayActionVolume} ${position.symbol}`\n    : 'Close'"), 'default Close label unless partial closing');

  // Root insets are read outside the Modal and passed into the keyed content.
  const outerStart = modalSource.indexOf('export function ModifyPositionModal');
  assert.ok(outerStart >= 0, 'outer modal component must be locatable');
  const outerSection = modalSource.slice(outerStart);
  const rootInsetsAt = outerSection.indexOf('const rootInsets = useSafeAreaInsets();');
  const modalTagAt = outerSection.indexOf('<Modal');
  assert.ok(rootInsetsAt >= 0, 'root insets are read in the outer component');
  assert.ok(modalTagAt > rootInsetsAt, 'root insets are read outside the Modal');
  assert.ok(outerSection.includes('rootBottomInset={rootInsets.bottom}'), 'root bottom inset reaches the content');
  assert.ok(outerSection.includes("edges={['top', 'left', 'right']}"), 'SafeAreaView skips double bottom padding');

  // Inside the Modal the effective inset never drops below the root value.
  assert.ok(modalSource.includes('const modalInsets = useSafeAreaInsets();'), 'content reads Modal insets');
  assert.ok(
    modalSource.includes('const effectiveBottomInset = Math.max(modalInsets.bottom, rootBottomInset);'),
    'Android Modal inset of 0 still clears the nav bar via the root inset',
  );
  assert.ok(
    modalSource.includes('const effectiveTopInset = Math.max(modalInsets.top, rootTopInset);'),
    'effective top inset takes the larger of Modal and root',
  );
});

test('16: Step 2A partial close forwards closeResponse & triggers feedback; runtime deps guard comment PUT; Modify CTA shows closed delta', async () => {
  // Step 2A partial close must forward closeResponse to onCommitPartialCloseLocal and fire onFeedbackSuccess.
  const brokerResponse = { status: 'closed', profit: 14.5, deal_ticket: 9001 };
  const recordedCloses: Array<{ ticketId: number; partialVolume?: number }> = [];
  const receivedCloseResponses: unknown[] = [];
  const rec = makeDeps({
    closePosition: async (ticketId, partialVolume) => {
      recordedCloses.push({ ticketId, partialVolume });
      return brokerResponse;
    },
    onCommitPartialCloseLocal: (ticketId, remainingVolume, closeResponse) => {
      rec.commitPartialCalls.push({ ticketId, remainingVolume });
      receivedCloseResponses.push(closeResponse);
    },
  });
  const outcome = await executeModifyPositionSubmit(
    {
      position: makePosition({ volume: 1, side: 'BUY' }),
      initialLevels: { sl: 0, tp: 0, comment: '' },
      volumeInput: '0.70',
      slInput: '',
      tpInput: '',
      commentInput: '',
      digits: 2,
      tickSize: null,
      volumeConstraints: makeConstraints(),
      hasProtectionReference: true,
    },
    rec.deps,
  );
  assert.equal(outcome.ok, true);
  assert.deepEqual(recordedCloses, [{ ticketId: 123, partialVolume: 0.3 }]);
  assert.deepEqual(rec.commitPartialCalls, [{ ticketId: 123, remainingVolume: 0.7 }]);
  assert.deepEqual(receivedCloseResponses, [brokerResponse]);
  assert.deepEqual(rec.feedbackSuccess, ['BUY']);

  // Modify-mode volume decrease CTA must format the closed delta (displayCloseDeltaVolume), not remaining volume.
  assert.ok(
    modalSource.includes('volumeDelta.direction === \'decrease\'\n        ? `Partial Close #${position.id} · ${displayCloseDeltaVolume} ${position.symbol}`'),
    'Modify-mode partial close CTA must show closed delta volume',
  );

  // Comment-bearing PUT /positions/:id in modifyPositionRuntimeDeps.ts must enforce bar-replay, SL/TP capability, and Terminal Journal.
  const commentBranchStart = runtimeDepsSource.indexOf('if (payload.comment !== undefined)');
  const commentBranchEnd = runtimeDepsSource.indexOf('return positionsApi.modifyPosition(', commentBranchStart);
  assert.ok(commentBranchStart >= 0 && commentBranchEnd > commentBranchStart);
  const commentBranch = runtimeDepsSource.slice(commentBranchStart, commentBranchEnd);
  assert.match(commentBranch, /assertLiveOrdersAllowed\('positions:modifyPosition'\)/);
  assert.match(commentBranch, /assertActiveExistingPositionSltpAllowed\(\)/);
  assert.match(commentBranch, /recordModifyPositionJournalRequest\(/);
  assert.match(commentBranch, /recordModifyPositionGatewayLatency\(/);
  assert.match(commentBranch, /recordModifyPositionJournalSuccess\(/);
  assert.match(commentBranch, /recordModifyPositionJournalFailure\(/);

  // Unmounted MiniTickChart / MiniMarketDepth exports are removed from barrel index.ts.
  const indexSource = readFileSync(path.resolve(__dirname, '../index.ts'), 'utf8');
  assert.ok(!indexSource.includes('MiniTickChart'));
  assert.ok(!indexSource.includes('MiniMarketDepth'));
});



