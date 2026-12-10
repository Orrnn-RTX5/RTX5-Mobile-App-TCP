// =============================================================================
// FILE: src/ui/components/TradePositionRow/tradePositionRowIosGesture.test.ts
//
// What this file does in the UI (in simple words):
// Source-contract regression test verifying that cross-platform swipe-to-reveal
// gestures work reliably on `TradePositionRow` cards rendered inside `TradeScreen`'s
// `FlatList` on both iOS and Android:
//   1. Uses a unified UI-thread `react-native-gesture-handler` `Gesture.Pan()`
//      worklet on both iOS and Android (no JS-thread `PanResponder` fallback and
//      no `.enabled(Platform.OS !== 'ios')` bypass).
//   2. Configures `activeOffsetX([-14, 14])` and `failOffsetY([-12, 12])` so
//      horizontal swipes activate smoothly at 120Hz while vertical list scrolling
//      yields natively to `FlatList` without locking `scrollEnabled`.
//   3. Wraps the card in `<GestureDetector gesture={panGesture} touchAction="pan-y">`
//      and keeps `TradeScreen`'s `FlatList` configured with `canCancelContentTouches`
//      on iOS so vertical list scrolling still works when starting on a row.
// =============================================================================

// Strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Synchronous file reader used to inspect UI component source files.
import { readFileSync } from 'node:fs';

// Path resolver used to build absolute paths from the workspace root.
import { resolve } from 'node:path';

// Node's built-in test runner.
import test from 'node:test';

// Helper that reads a project source file as a UTF-8 string.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Verify that `TradePositionRow.tsx` and `TradeScreen.tsx` preserve the unified UI-thread swipe gesture contract.
test('trade row uses unified UI-thread RNGH Gesture.Pan across iOS and Android inside FlatList', () => {
  // Read `TradePositionRow.tsx` source code.
  const rowSource = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');

  // Read `TradeScreen.tsx` source code.
  const tradeSource = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');

  // 1. Imports `GestureDetector` and `Gesture` from `react-native-gesture-handler`, with no JS-thread `PanResponder`.
  assert.match(rowSource, /import \{[^}]*GestureDetector[^}]*Gesture[^}]*\} from 'react-native-gesture-handler'/);
  assert.doesNotMatch(rowSource, /PanResponder|iosSwipePanResponder/);

  // 2. RNGH `Gesture.Pan()` stays enabled on both iOS and Android (not disabled on iOS).
  assert.doesNotMatch(rowSource, /\.enabled\(Platform\.OS !== 'ios'\)/);

  // 3. Configures exact horizontal activation offset `[-14, 14]` and vertical fail offset `[-12, 12]`.
  assert.match(rowSource, /const TRADE_ROW_SWIPE_ACTIVE_OFFSET_X: \[number, number\] = \[-14, 14\];/);
  assert.match(rowSource, /const TRADE_ROW_SWIPE_FAIL_OFFSET_Y: \[number, number\] = \[-12, 12\];/);
  assert.match(
    rowSource,
    /const panGesture = useMemo\([\s\S]*Gesture\.Pan\(\)[\s\S]*\.activeOffsetX\(TRADE_ROW_SWIPE_ACTIVE_OFFSET_X\)[\s\S]*\.failOffsetY\(TRADE_ROW_SWIPE_FAIL_OFFSET_Y\)/,
  );

  // 4. Ignores rightward drags when the drawer is already closed so closed rows never jitter.
  assert.match(
    rowSource,
    /if \(!overlayOpenShared\.value && translateX\.value >= TRADE_ROW_ACTIONS_WIDTH - 1 && event\.translationX >= 0\)/,
  );

  // 5. Runs gesture lifecycle callbacks on the UI thread (`'worklet'`) and settles interrupted swipes in `.onFinalize`.
  assert.match(rowSource, /\.onStart\(\(event\) => \{\s*'worklet';/);
  assert.match(rowSource, /\.onUpdate\(\(event\) => \{\s*'worklet';/);
  assert.match(rowSource, /\.onEnd\(\(event\) => \{\s*'worklet';/);
  assert.match(rowSource, /\.onFinalize\(\(_event, success\) => \{\s*'worklet';/);

  // 6. Wraps the card in `<GestureDetector gesture={panGesture} touchAction="pan-y">`.
  assert.match(rowSource, /<GestureDetector gesture=\{panGesture\} touchAction="pan-y">/);

  // 7. `TradeScreen`'s `FlatList` must keep `keyboardShouldPersistTaps="always"` and `canCancelContentTouches={Platform.OS === 'ios'}`.
  assert.match(tradeSource, /<FlatList[\s\S]*keyboardShouldPersistTaps="always"[\s\S]*canCancelContentTouches=\{Platform\.OS === 'ios'\}/);
});
