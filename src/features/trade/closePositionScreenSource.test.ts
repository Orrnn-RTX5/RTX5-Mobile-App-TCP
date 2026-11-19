// ============================================================================
// FILE: src/features/trade/closePositionScreenSource.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Source-contract tests for the Close Position screen UI. Protects dark-
//   theme semantic success/error colors, visible loading spinner styling, and
//   displaying live Floating P/L (unrealized profit or loss) computed from the
//   current market quote.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const source = readFileSync(resolve(process.cwd(), 'src/features/trade/ClosePositionScreen.tsx'), 'utf8');

// Verify status banners, spinner color, and secondary button background use theme tokens in dark mode
test('close position dark theme uses semantic status colors and visible loading feedback', () => {
  assert.match(source, /const styles = useMemo\(\(\) => makeStyles\(T, isDark\), \[T, isDark\]\);/);
  assert.match(source, /<View style=\{\[styles\.statusBox, closeError \? styles\.statusBoxError : styles\.statusBoxSuccess\]\}>/);
  assert.match(source, /statusBoxSuccess:[\s\S]*backgroundColor: T\.upGlow/);
  assert.match(source, /statusBoxError:[\s\S]*backgroundColor: T\.downGlow/);
  assert.match(source, /statusTextSuccess:[\s\S]*color: T\.trading\.profit/);
  assert.match(source, /statusTextError:[\s\S]*color: T\.trading\.loss/);
  assert.match(source, /<ActivityIndicator color="#FFFFFF" \/>/);
  assert.match(source, /secondaryBtn:[\s\S]*backgroundColor: isDark \? CARD_DARK : T\.glass1/);
  assert.doesNotMatch(source, /styles\.success|successText|rgba\(74,222,128/);
});

// Verify the screen calculates unrealized profit/loss via live quote metrics and labels it "Floating P/L"
test('close position shows floating P/L from live quote metrics', () => {
  assert.match(source, /resolveLivePositionPnl/);
  assert.match(source, /t\('Floating P\/L'\)/);
  assert.doesNotMatch(source, /t\('Real-time P\/L'\)/);
});
