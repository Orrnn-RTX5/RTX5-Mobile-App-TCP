// =============================================================================
// FILE: chartWindowManagerOverlaySource.test.ts
//
// Tests the "Charts" window manager panel. It opens over the chart screen and lets the user add a
// second chart (New Window), choose how two charts are tiled (one above the other, or side by
// side), pick charts to remove, and swap their order, like the same panel in MT5 (MetaTrader 5).
//
// How it checks: it reads the panel source file as plain text and searches for its props, its
// labels, its controls and its closing behaviour. It does not draw the panel.
// =============================================================================

// Test tools and the file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// The window manager panel source, read once as text.
const source = readFileSync(
  resolve(process.cwd(), 'src/features/chart/components/ChartWindowManagerOverlay.tsx'),
  'utf8',
);

// Rule: the panel takes every prop the chart screen needs to control it: visible flag, panes,
// selected panes to remove, open limits, and the action callbacks. Each name must appear as a
// word.
test('chart window manager exposes the complete controlled integration contract', () => {
  for (const prop of [
    'visible',
    'panes',
    'selectedRemovalIds',
    'canOpen',
    'maxReached',
    'onClose',
    'onNewWindow',
    'onToggleRemoval',
    'onRemove',
    'onSetHorizontal',
    'onSetVertical',
    'onMovePane',
  ]) {
    assert.match(source, new RegExp(`\\b${prop}\\b`));
  }
});

// Rule: the panel shows the MT5 labels (Charts, New Window, Tile Horizontally, Tile Vertically,
// Remove), a check box and a reorder handle per row, and turns New Window and Remove off when they
// cannot be used.
test('chart window manager mirrors the MT5 actions and two-pane row controls', () => {
  assert.match(source, />Charts<\/Text>/);
  assert.match(source, />\s*New Window\s*<\/Text>/);
  assert.match(source, />Tile Horizontally<\/Text>/);
  assert.match(source, />Tile Vertically<\/Text>/);
  assert.match(source, />\s*Remove\s*<\/Text>/);
  assert.match(source, /accessibilityRole="checkbox"/);
  assert.match(source, /name="reorder-three-outline"/);
  assert.match(source, /disabled=\{!newWindowEnabled\}/);
  assert.match(source, /disabled=\{!removeEnabled\}/);
});

// Rule: the panel uses the fast touch button, follows the current theme only while open, draws
// nothing while hidden, closes with the Android back button and with a tap on the dark background,
// and tells screen readers it is a modal window.
test('overlay uses current theme, fast-touch actions, backdrop close, and Android back close', () => {
  assert.match(source, /FastPressable as Pressable/);
  assert.match(source, /useTheme\(\{ active: visible \}\)/);
  assert.match(source, /if \(!visible\) \{\s*return null;/);
  assert.match(source, /BackHandler\.addEventListener\('hardwareBackPress'/);
  assert.match(source, /testID="chart-window-manager-backdrop"[\s\S]*onPress=\{onClose\}/);
  assert.match(source, /accessibilityViewIsModal/);
});
