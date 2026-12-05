// =============================================================================
// FILE: src/features/auth/tradeChoiceSheetAnimation.test.ts
//
// What this test file protects:
// - Prevents the logged-out Buy/Sell "Trading Account Required" bottom sheet
//   from shrinking or jumping on Android when `<Modal>` opens:
//     1. `GuestFlowHost` seeds `<SafeAreaProvider initialMetrics={initialWindowMetrics}>`
//        so Frame 0 inside the Modal never collapses `insets.bottom` to 0.
//     2. `resolveStableChoiceSheetInsets` preserves boot bottom/top insets even
//        if a newly mounted Modal transiently reports zero insets.
//     3. `isChoiceSheetModalRootSettled` gates Android's pre-translucent layout
//        pass (`893dp < 960dp`) so the sheet never paints floating above the
//        bottom tab bar before sliding up smoothly from the bottom edge.
//     4. `TradeAccountChoiceSheet` uses strictly 1:1 `translateY` motion (never
//        scale/height shrinking) driven atomically on the Reanimated UI thread.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  isChoiceSheetModalRootSettled,
  resolveChoiceSheetEntryTranslateY,
  resolveStableChoiceSheetInsets,
} from './tradeChoiceSheetAnimation';

test('resolveStableChoiceSheetInsets prevents transient 0 bottom/top inset collapse inside a fresh Modal', () => {
  const initial = { top: 36, right: 0, bottom: 24, left: 0 };

  assert.deepEqual(
    resolveStableChoiceSheetInsets({ top: 0, right: 0, bottom: 0, left: 0 }, initial),
    { top: 36, right: 0, bottom: 24, left: 0 },
  );

  // Live positive insets override boot metrics cleanly (e.g. orientation change).
  assert.deepEqual(
    resolveStableChoiceSheetInsets({ top: 44, right: 12, bottom: 34, left: 12 }, initial),
    { top: 44, right: 12, bottom: 34, left: 12 },
  );
});

test('isChoiceSheetModalRootSettled waits for Android edge-to-edge Modal expansion and opens immediately on iOS', () => {
  // Android pre-translucent frame on 1080x2400 @ 400dpi (893.2dp < 960dp): wait!
  assert.equal(isChoiceSheetModalRootSettled('android', 893.2, 893.2, 960), false);

  // Android settled full-screen edge-to-edge frame (960dp >= 958dp): ready!
  assert.equal(isChoiceSheetModalRootSettled('android', 960, 893.2, 960), true);
  assert.equal(isChoiceSheetModalRootSettled('android', 958.5, 958.5, 960), true);

  // iOS and Web are settled on Frame 1.
  assert.equal(isChoiceSheetModalRootSettled('ios', 844, 844, 844), true);
  assert.equal(isChoiceSheetModalRootSettled('web', 720, 720, 900), true);
});

test('resolveChoiceSheetEntryTranslateY prefers exact measured height and clamps fallback cleanly', () => {
  assert.equal(resolveChoiceSheetEntryTranslateY(326.4, 960, 12), 339);
  assert.equal(resolveChoiceSheetEntryTranslateY(326.4, 960, 24), 351);
  assert.equal(resolveChoiceSheetEntryTranslateY(0, 960), 403);
  assert.equal(resolveChoiceSheetEntryTranslateY(0, 500), 300);
  assert.equal(resolveChoiceSheetEntryTranslateY(0, 1400), 440);
});

test('GuestFlowHost and LoginAccountScreen wire initialMetrics and non-shrinking Reanimated slide motion', () => {
  const hostSource = readFileSync(
    resolve(process.cwd(), 'src/features/auth/GuestFlowHost.tsx'),
    'utf8',
  );
  const loginSource = readFileSync(
    resolve(process.cwd(), 'src/features/auth/LoginAccountScreen.tsx'),
    'utf8',
  );

  assert.match(hostSource, /import \{ initialWindowMetrics, SafeAreaProvider \} from 'react-native-safe-area-context'/);
  assert.match(hostSource, /<SafeAreaProvider initialMetrics=\{initialWindowMetrics\}/);

  const sheetStart = loginSource.indexOf('function TradeAccountChoiceSheet(');
  const sheetEnd = loginSource.indexOf('export function LoginAccountScreen(', sheetStart);
  assert.ok(sheetStart > 0 && sheetEnd > sheetStart);
  const sheetSource = loginSource.slice(sheetStart, sheetEnd);

  assert.match(sheetSource, /resolveStableChoiceSheetInsets\(insets, initialWindowMetrics\?\.insets\)/);
  assert.match(sheetSource, /isChoiceSheetModalRootSettled\(/);
  assert.match(sheetSource, /transform: \[\{ translateY: sheetTranslateY\.value \}\]/);
  assert.doesNotMatch(sheetSource, /scale[XY]?\s*:/, 'choice sheet must never shrink/scale during open or close');
  assert.doesNotMatch(sheetSource, /draftSummary|isSellDraft/, 'choice sheet must not display the BUY/SELL symbol lots pill');
});
