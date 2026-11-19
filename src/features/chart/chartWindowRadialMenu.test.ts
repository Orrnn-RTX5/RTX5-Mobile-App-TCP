// =============================================================================
// FILE: chartWindowRadialMenu.test.ts
//
// Tests the round tap menu (radial menu) for the second chart pane when the screen is split. When
// the user long-presses or taps a small chart pane, the pane reports where the finger was. The app
// then opens the round menu on the big chart at the matching place.
//
// How it checks: it runs the real helper functions with one sample gesture and compares the
// results. The rules protected here:
// 1. A gesture is accepted only if it comes from the chart data that is drawn right now.
// 2. The tap position is scaled from the small pane to the full chart size.
// 3. The menu request is still valid only for the same pane, chart and login.
// =============================================================================

// Test tools and the radial menu helpers under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createChartWindowRadialMenuRequest,
  isChartWindowRadialMenuRequestConfirmed,
  mapChartWindowGestureToMenuAnchor,
  resolveChartWindowPaneGesture,
} from './chartWindowRadialMenu';

// A sample tap from a pane: position and pane size in pixels, the price under the finger, and the
// data it was drawn from (session, gold XAUUSD, 5 minute candles, data version 7).
const gesturePayload = {
  x: 75,
  y: 40,
  width: 300,
  height: 200,
  price: 4386.03,
  dataContextKey: 'session:XAUUSD:M5',
  dataGeneration: 7,
};

// The login the gesture belongs to.
const ownerCredentialScopeKey = 'session:7:credential-a';

// Rule: a tap is refused if the pane now shows another symbol or a newer data version, and it is
// accepted only when both match. This stops a late tap from an old chart from opening a menu on
// the new chart.
test('preview gestures require the exact painted data context and generation', () => {
  // Wrong symbol (BTCUSD instead of XAUUSD): refused.
  assert.equal(
    resolveChartWindowPaneGesture(gesturePayload, 'session:BTCUSD:M5', 7, ownerCredentialScopeKey),
    null,
  );

  // Same symbol but data version 8 instead of 7: refused.
  assert.equal(
    resolveChartWindowPaneGesture(gesturePayload, 'session:XAUUSD:M5', 8, ownerCredentialScopeKey),
    null,
  );

  // Everything matches: the gesture comes back with the login key added.
  assert.deepEqual(
    resolveChartWindowPaneGesture(gesturePayload, 'session:XAUUSD:M5', 7, ownerCredentialScopeKey),
    { ...gesturePayload, ownerCredentialScopeKey },
  );
});

// Rule: a tap at one quarter across and one fifth down the small pane opens the menu at the same
// share of the full chart (twice as big here), with the same price.
test('auxiliary tap coordinates map proportionally into the selected full chart', () => {
  const gesture = resolveChartWindowPaneGesture(
    gesturePayload,
    'session:XAUUSD:M5',
    7,
    ownerCredentialScopeKey,
  );

  assert.ok(gesture);
  assert.deepEqual(
    mapChartWindowGestureToMenuAnchor(gesture, { width: 600, height: 400 }),
    { x: 150, y: 80, price: 4386.03 },
  );
});

// Rule: a menu request made from a gesture stays valid only while the pane still shows the same
// symbol and timeframe, and only for the same login. Otherwise the menu could act on the wrong
// chart.
test('radial request must still match the transactionally confirmed pane context', () => {
  const pane = { id: 'chart-window-2', symbol: 'XAUUSD', timeframe: 'M5' } as const;
  const gesture = resolveChartWindowPaneGesture(
    gesturePayload,
    'session:XAUUSD:M5',
    7,
    ownerCredentialScopeKey,
  );

  assert.ok(gesture);
  const request = createChartWindowRadialMenuRequest(pane, gesture);

  // Same pane, same chart: valid.
  assert.equal(
    isChartWindowRadialMenuRequestConfirmed(request, pane, {
      symbol: 'XAUUSD',
      timeframe: 'M5',
    }),
    true,
  );

  // A different login: not valid.
  assert.equal(
    isChartWindowRadialMenuRequestConfirmed(
      request,
      pane,
      { symbol: 'XAUUSD', timeframe: 'M5' },
      'session:8:credential-b',
    ),
    false,
  );

  // The pane now shows BTCUSD: not valid.
  assert.equal(
    isChartWindowRadialMenuRequestConfirmed(request, pane, {
      symbol: 'BTCUSD',
      timeframe: 'M5',
    }),
    false,
  );
});
