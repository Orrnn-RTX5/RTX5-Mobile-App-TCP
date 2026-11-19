// =============================================================================
// FILE: src/ui/components/TradePositionRow/tradePositionRowIosGesture.test.ts
//
// What this file does in the UI (in simple words):
// Source-contract regression test verifying that iOS swipe-to-reveal gestures
// work reliably on `TradePositionRow` cards rendered inside `TradeScreen`'s
// `FlatList`:
//   1. Disables `react-native-gesture-handler`'s `Gesture.Pan()` on iOS so it
//      does not lose touch competition against the native iOS `UIScrollView`.
//   2. Uses a React Native `PanResponder` fallback (`iosSwipePanResponder`) that
//      claims horizontal drags in the capture phase (`onMoveShouldSetPanResponderCapture`)
//      when swiping left (`dx < 0`) or when the action drawer is already open,
//      and refuses responder termination (`onPanResponderTerminationRequest: () => false`).
//   3. Verifies that `TradeScreen`'s `FlatList` enables `canCancelContentTouches`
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

// Verify that `TradePositionRow.tsx` and `TradeScreen.tsx` preserve the iOS swipe gesture contract.
test('trade row keeps an iOS responder fallback for swipe actions inside FlatList', () => {
  // Read `TradePositionRow.tsx` source code.
  const rowSource = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');

  // Read `TradeScreen.tsx` source code.
  const tradeSource = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');

  // 1. `PanResponder` must be imported from `react-native`.
  assert.match(rowSource, /import \{[^}]*PanResponder[^}]*\} from 'react-native'/);

  // 2. RNGH `Gesture.Pan()` must be disabled on iOS so `iosSwipePanResponder` handles iOS swipes.
  assert.match(rowSource, /\.enabled\(Platform\.OS !== 'ios'\)/);

  // 3. `iosSwipePanResponder` must be memoized and created via `PanResponder.create`.
  assert.match(rowSource, /const iosSwipePanResponder = useMemo\([\s\S]*PanResponder\.create\(\{/);

  // 4. Must intercept horizontal drags during the capture phase on move.
  assert.match(rowSource, /onMoveShouldSetPanResponderCapture: \(_event, gestureState\) => \{/);

  // 5. Must require horizontal distance to exceed vertical distance * `TRADE_ROW_IOS_SWIPE_VERTICAL_RATIO`.
  assert.match(rowSource, /horizontalDistance > verticalDistance \* TRADE_ROW_IOS_SWIPE_VERTICAL_RATIO/);

  // 6. Must claim the gesture only on leftward swipe (`dx < 0`) or while the action drawer is already visible.
  assert.match(rowSource, /return isHorizontalSwipe && \(gestureState\.dx < 0 \|\| overlayIsVisible\)/);

  // 7. Must refuse responder termination so the parent FlatList does not steal an active horizontal swipe.
  assert.match(rowSource, /onPanResponderTerminationRequest: \(\) => false/);

  // 8. Must attach `iosSwipePanResponder.panHandlers` only when `Platform.OS === 'ios'`.
  assert.match(rowSource, /const iosSwipePanHandlers = Platform\.OS === 'ios' \? iosSwipePanResponder\.panHandlers : \{\}/);

  // 9. Must spread `iosSwipePanHandlers` onto the row's outer `<Animated.View>`.
  assert.match(rowSource, /<Animated\.View[\s\S]*\{\.\.\.iosSwipePanHandlers\}/);

  // 10. `TradeScreen`'s `FlatList` must keep `keyboardShouldPersistTaps="always"` and `canCancelContentTouches={Platform.OS === 'ios'}`.
  assert.match(tradeSource, /<FlatList[\s\S]*keyboardShouldPersistTaps="always"[\s\S]*canCancelContentTouches=\{Platform\.OS === 'ios'\}/);
});
