// ============================================================================
// FILE: src/features/settings/loginKeyboardLayout.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for calculating how far the Login form should scroll when the
//   on-screen keyboard opens. Ensures covered fields move cleanly above the
//   keyboard across resize/overlay modes, taller keyboards, and landscape
//   screens without ever producing negative or invalid scroll offsets.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveLoginFieldScrollOffset } from './loginKeyboardLayout';

const layout = {
  fieldTop: 480, fieldHeight: 90, viewportTop: 100,
  viewportHeight: 700, keyboardTop: 500, scrollOffset: 0,
};

// Verify a field covered by the keyboard scrolls up just enough to sit cleanly above it with margin
test('a keyboard covering Password scrolls the entire field above it with a gap', () => {
  assert.equal(resolveLoginFieldScrollOffset(layout), 86);
});

// Verify Android resize-mode and overlay-mode viewports compute the exact same target scroll offset
test('native resize and overlay keyboard layouts produce the same scroll offset', () => {
  assert.equal(resolveLoginFieldScrollOffset({ ...layout, viewportHeight: 400 }), 86);
});

// Verify already-visible fields do not jump and fields clipped near the top scroll back gently into view
test('a visible field stays in place and moving focus upward scrolls back only as needed', () => {
  assert.equal(resolveLoginFieldScrollOffset({ ...layout, fieldTop: 200, scrollOffset: 180 }), 180);
  assert.equal(resolveLoginFieldScrollOffset({ ...layout, fieldTop: 80, scrollOffset: 180 }), 144);
});

// Verify taller keyboards or shorter landscape viewports increase scroll distance to keep the field visible
test('switching to a taller keyboard or a smaller landscape viewport keeps the input above it', () => {
  assert.equal(resolveLoginFieldScrollOffset({ ...layout, keyboardTop: 420 }), 166);
  assert.equal(resolveLoginFieldScrollOffset({ ...layout, viewportHeight: 280 }), 206);
});

// Verify scroll offsets clamp at zero and zero-height or non-numeric measurements safely return zero
test('scroll offsets never become negative and invalid measurements do not move the form', () => {
  assert.equal(resolveLoginFieldScrollOffset({ ...layout, fieldTop: 80, scrollOffset: 10 }), 0);
  assert.equal(resolveLoginFieldScrollOffset({ ...layout, fieldHeight: 0 }), 0);
  assert.equal(resolveLoginFieldScrollOffset({ ...layout, viewportHeight: 0 }), 0);
  assert.equal(resolveLoginFieldScrollOffset({ ...layout, keyboardTop: NaN }), 0);
});
