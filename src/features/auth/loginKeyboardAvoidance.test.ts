// ============================================================================
// FILE: src/features/auth/loginKeyboardAvoidance.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit and source-contract tests for iOS & Android keyboard avoidance on
//   `LoginAccountScreen` (both `variant="broker"` when adding/switching accounts
//   while already logged in and `variant="login"`). Ensures the ScrollView
//   viewport terminates flush at the iOS keyboard top (no overlap/bleed under
//   iOS's keyboard), keeps focused credentials + the Login button visible across
//   iPhone/iPad/Android form factors, and handles QuickType frame resizes.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  LOGIN_KEYBOARD_BOTTOM_GAP_PX,
  LOGIN_KEYBOARD_TOP_GAP_PX,
  resolveLoginIosKeyboardContainerPadding,
  resolveLoginIosVisibleKeyboardHeight,
  resolveLoginKeyboardScrollOffset,
} from './loginKeyboardAvoidance';

test('resolveLoginIosVisibleKeyboardHeight handles docked iPhones, hide frames, and floating/undocked iPad keyboards', () => {
  // iPhone 15/16 Pro portrait with QuickType bar (336pt) and secure Password without QuickType (291pt)
  assert.equal(
    resolveLoginIosVisibleKeyboardHeight({ height: 336, width: 393, screenY: 516 }, 852, 393),
    336,
  );
  assert.equal(
    resolveLoginIosVisibleKeyboardHeight({ height: 291, width: 393, screenY: 561 }, 852, 393),
    291,
  );

  // Closing notification: UIKit keeps height non-zero while screenY moves to windowHeight
  assert.equal(
    resolveLoginIosVisibleKeyboardHeight({ height: 336, width: 393, screenY: 852 }, 852, 393),
    0,
  );
  assert.equal(
    resolveLoginIosVisibleKeyboardHeight({ height: 336, width: 393, screenY: 900 }, 852, 393),
    0,
  );

  // iPad floating keyboard (width < 72% of windowWidth) and undocked/split keyboard return 0
  assert.equal(
    resolveLoginIosVisibleKeyboardHeight({ height: 260, width: 320, screenY: 500 }, 1024, 768),
    0,
  );
  assert.equal(
    resolveLoginIosVisibleKeyboardHeight({ height: 260, width: 768, screenY: 520 }, 1024, 768),
    0,
  );
  // Docked full-width iPad keyboard reports exact overlap
  assert.equal(
    resolveLoginIosVisibleKeyboardHeight({ height: 313, width: 768, screenY: 711 }, 1024, 768),
    313,
  );

  // Missing / non-finite values fail closed to 0
  assert.equal(resolveLoginIosVisibleKeyboardHeight(undefined, 852, 393), 0);
  assert.equal(resolveLoginIosVisibleKeyboardHeight({ height: Number.NaN, screenY: Number.NaN }, 852, 393), 0);
});

test('resolveLoginIosKeyboardContainerPadding aligns ScrollView flush with keyboard top without double-padding <Screen>', () => {
  // Broker layout inside <Screen> on Face ID iPhone (bottomPad = 34pt)
  const faceIdPad = resolveLoginIosKeyboardContainerPadding(336, 34);
  assert.equal(faceIdPad, 302);
  assert.equal(faceIdPad + 34, 336);

  // Password field (no QuickType bar: 291pt)
  const passwordPad = resolveLoginIosKeyboardContainerPadding(291, 34);
  assert.equal(passwordPad, 257);
  assert.equal(passwordPad + 34, 291);

  // Home-button iPhone SE (insets.bottom = 0, Screen bottomPad = 8pt)
  const sePad = resolveLoginIosKeyboardContainerPadding(260, 8);
  assert.equal(sePad, 252);
  assert.equal(sePad + 8, 260);

  // Classic login layout (no <Screen> bottom padding)
  assert.equal(resolveLoginIosKeyboardContainerPadding(336, 0), 336);

  // Closed keyboard always returns 0
  assert.equal(resolveLoginIosKeyboardContainerPadding(0, 34), 0);
  assert.equal(resolveLoginIosKeyboardContainerPadding(-12, 34), 0);
});

test('resolveLoginKeyboardScrollOffset keeps focused input and Login button cleanly above iOS keyboard on iPhone', () => {
  // Broker login card geometry: panel 190..643, LOGIN 266..339, PASSWORD 351..424, Login btn 573..627, contentHeight 691
  const brokerLayout = {
    actionBottom: 643,
    contentHeight: 691,
  };

  // Case 1: iPhone 15/16 Pro focusing LOGIN with QuickType bar (shrunk viewport = 397pt)
  const loginY = resolveLoginKeyboardScrollOffset({
    ...brokerLayout,
    fieldTop: 266,
    fieldHeight: 73,
    viewportHeight: 397,
  });
  assert.equal(loginY, 254);
  // LOGIN stays >= 12pt below header and well above keyboard
  assert.ok(266 - loginY >= LOGIN_KEYBOARD_TOP_GAP_PX);
  assert.ok(339 - loginY <= 397 - LOGIN_KEYBOARD_BOTTOM_GAP_PX);
  // Login button (573..627) AND card bottom (643) are completely above the keyboard (397pt)!
  assert.ok(627 - loginY < 397);
  assert.ok(643 - loginY < 397);

  // Case 2: iPhone 15/16 Pro focusing PASSWORD without QuickType bar (shrunk viewport = 442pt)
  const passwordY = resolveLoginKeyboardScrollOffset({
    ...brokerLayout,
    fieldTop: 351,
    fieldHeight: 73,
    viewportHeight: 442,
  });
  assert.equal(passwordY, 217);
  assert.ok(351 - passwordY >= LOGIN_KEYBOARD_TOP_GAP_PX);
  assert.ok(424 - passwordY <= 442 - LOGIN_KEYBOARD_BOTTOM_GAP_PX);
  // Full card bottom (643) sits cleanly 16pt above the keyboard top!
  assert.equal(643 - passwordY, 442 - LOGIN_KEYBOARD_BOTTOM_GAP_PX);

  // Case 3: iPhone 15/16 Pro focusing PASSWORD with QuickType bar shown (e.g. eye toggle revealed text, viewport = 397pt)
  const passwordVisibleTextY = resolveLoginKeyboardScrollOffset({
    ...brokerLayout,
    fieldTop: 351,
    fieldHeight: 73,
    viewportHeight: 397,
  });
  assert.equal(passwordVisibleTextY, 262);
  assert.ok(351 - passwordVisibleTextY >= LOGIN_KEYBOARD_TOP_GAP_PX);
  assert.equal(643 - passwordVisibleTextY, 397 - LOGIN_KEYBOARD_BOTTOM_GAP_PX);
});

test('resolveLoginKeyboardScrollOffset handles compact phones, landscape viewports, tall Android screens, and prevents overshoot', () => {
  // Compact iPhone SE (viewport = 260pt): focused field is never pushed under header or covered by keyboard
  const seLoginY = resolveLoginKeyboardScrollOffset({
    fieldTop: 266,
    fieldHeight: 73,
    actionBottom: 643,
    viewportHeight: 260,
    contentHeight: 691,
  });
  assert.equal(seLoginY, 254);
  assert.equal(266 - seLoginY, LOGIN_KEYBOARD_TOP_GAP_PX);
  assert.ok(339 - seLoginY <= 260 - LOGIN_KEYBOARD_BOTTOM_GAP_PX);

  const sePasswordY = resolveLoginKeyboardScrollOffset({
    fieldTop: 351,
    fieldHeight: 73,
    actionBottom: 643,
    viewportHeight: 260,
    contentHeight: 691,
  });
  assert.equal(sePasswordY, 339);
  assert.equal(351 - sePasswordY, LOGIN_KEYBOARD_TOP_GAP_PX);
  assert.ok(424 - sePasswordY <= 260 - LOGIN_KEYBOARD_BOTTOM_GAP_PX);

  // Landscape phone (viewport = 133pt)
  const landscapeY = resolveLoginKeyboardScrollOffset({
    fieldTop: 351,
    fieldHeight: 73,
    actionBottom: 643,
    viewportHeight: 133,
    contentHeight: 691,
  });
  assert.ok(351 - landscapeY >= LOGIN_KEYBOARD_TOP_GAP_PX);
  assert.ok(424 - landscapeY <= 133 - LOGIN_KEYBOARD_BOTTOM_GAP_PX);

  // Ultra-cramped landscape (viewport = 80pt < fieldHeight + topGap + bottomGap)
  const ultraCrampedY = resolveLoginKeyboardScrollOffset({
    fieldTop: 351,
    fieldHeight: 73,
    actionBottom: 643,
    viewportHeight: 80,
    contentHeight: 691,
  });
  assert.ok(351 - ultraCrampedY >= 0);
  assert.ok(424 - ultraCrampedY <= 80);

  // Tall Android device (viewport = 524dp): reveals entire login card + Login button cleanly above keyboard
  const androidY = resolveLoginKeyboardScrollOffset({
    fieldTop: 266,
    fieldHeight: 73,
    actionBottom: 643,
    viewportHeight: 524,
    contentHeight: 691,
  });
  assert.equal(androidY, 135);
  assert.equal(643 - androidY, 524 - LOGIN_KEYBOARD_BOTTOM_GAP_PX);

  // Never exceeds max scrollable offset (contentHeight - viewportHeight) so iOS never rubber-band bounces
  const clampedY = resolveLoginKeyboardScrollOffset({
    fieldTop: 351,
    fieldHeight: 73,
    actionBottom: 643,
    viewportHeight: 400,
    contentHeight: 650,
  });
  assert.equal(clampedY, 250);
});

test('resolveLoginKeyboardScrollOffset avoids jumping when switching Login <-> Password or toggling password visibility', () => {
  const brokerLayout = {
    actionBottom: 643,
    contentHeight: 703, // scrollContent with paddingBottom: 60 while iOS keyboard is open
  };

  // First tap on LOGIN from top (scrollOffset = 0) glides once to 254
  const initialLoginY = resolveLoginKeyboardScrollOffset({
    ...brokerLayout,
    fieldTop: 266,
    fieldHeight: 73,
    viewportHeight: 397,
    currentScrollOffset: 0,
  });
  assert.equal(initialLoginY, 254);

  // Moving to PASSWORD (QuickType bar hides -> viewport grows 397 -> 442) causes ZERO jump
  const switchedToPasswordY = resolveLoginKeyboardScrollOffset({
    ...brokerLayout,
    fieldTop: 351,
    fieldHeight: 73,
    viewportHeight: 442,
    currentScrollOffset: initialLoginY,
  });
  assert.equal(switchedToPasswordY, 254);

  // Toggling eye icon to show password (QuickType bar returns -> viewport 397) causes ZERO jump
  const toggledEyeY = resolveLoginKeyboardScrollOffset({
    ...brokerLayout,
    fieldTop: 351,
    fieldHeight: 73,
    viewportHeight: 397,
    currentScrollOffset: switchedToPasswordY,
  });
  assert.equal(toggledEyeY, 254);

  // Tapping back to LOGIN causes ZERO jump
  const backToLoginY = resolveLoginKeyboardScrollOffset({
    ...brokerLayout,
    fieldTop: 266,
    fieldHeight: 73,
    viewportHeight: 397,
    currentScrollOffset: toggledEyeY,
  });
  assert.equal(backToLoginY, 254);

  // Android tall viewport (524dp): switching LOGIN <-> PASSWORD at scrollOffset 135 causes ZERO jump
  assert.equal(
    resolveLoginKeyboardScrollOffset({
      fieldTop: 351,
      fieldHeight: 73,
      actionBottom: 643,
      viewportHeight: 524,
      contentHeight: 691,
      currentScrollOffset: 135,
    }),
    135,
  );
});

test('LoginAccountScreen wires explicit iOS keyboard padding and viewport-aware scrolling instead of overlapping native insets', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/auth/LoginAccountScreen.tsx'),
    'utf8',
  );

  // Must NOT use automaticallyAdjustKeyboardInsets on LoginAccountScreen (it leaves ScrollView painting behind the iOS keyboard and fights scrollTo)
  assert.doesNotMatch(source, /automaticallyAdjustKeyboardInsets/);

  // Must subscribe to all 5 UIKit keyboard events on iOS (including QuickType resize via keyboardWillChangeFrame and final keyboardDidShow)
  assert.match(source, /Keyboard\.addListener\('keyboardWillShow'/);
  assert.match(source, /Keyboard\.addListener\('keyboardWillChangeFrame'/);
  assert.match(source, /Keyboard\.addListener\('keyboardDidShow'/);
  assert.match(source, /Keyboard\.addListener\('keyboardWillHide'/);
  assert.match(source, /Keyboard\.addListener\('keyboardDidHide'/);

  // Hidden preview copy and trade choice popup must never attach keyboard listeners
  assert.match(source, /if \(props\.preview \|\| props\.choicePopup \|\| Platform\.OS === 'web'\)/);

  // Both broker and login variants must apply iOS keyboard container padding, Frame-0 stable insets, and jump-free scroll tracking
  assert.match(source, /resolveStableChoiceSheetInsets\(insets, initialWindowMetrics\?\.insets\)/);
  assert.match(source, /resolveLoginIosKeyboardContainerPadding\(iosKeyboardHeight, brokerScreenBottomInset\)/);
  assert.match(source, /resolveLoginIosKeyboardContainerPadding\(iosKeyboardHeight, 0\)/);
  assert.match(source, /resolveLoginKeyboardScrollOffset\(/);
  assert.match(source, /currentScrollOffset: scrollOffsetRef\.current/);
  assert.match(source, /LOGIN_KEYBOARD_SCROLL_EPSILON_PX/);
  assert.match(source, /onScroll=\{handleScroll\}/);
  assert.match(source, /applyIosKeyboardHeight\(nextHeight, event, false\)/);
  assert.match(source, /iosBrokerKeyboardBottomPadding > 0 \? \{ paddingBottom: iosBrokerKeyboardBottomPadding \} : null/);
  assert.match(source, /iosLoginKeyboardBottomPadding > 0 \? \{ paddingBottom: iosLoginKeyboardBottomPadding \} : null/);
});
