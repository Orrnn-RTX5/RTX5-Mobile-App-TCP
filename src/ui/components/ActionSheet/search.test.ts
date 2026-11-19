// ============================================================================
// FILE: src/ui/components/ActionSheet/search.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit and source-contract tests for searchable ActionSheet pickers (such as
//   symbol, drawing tool, or country lists). Verifies case-insensitive search
//   across raw labels, translated labels, and subtitles, stable item keys,
//   scroll-to-top resets on query change, and blank query handling.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { actionSheetActionKey, filterActionSheetActions, searchableActionListKey } from './search';

// Checks that search filtering matches raw English labels, localized translations, and subtitles case-insensitively
test('action sheet search matches raw, localized, and subtitle text', () => {
  const actions = [
    { label: 'Horizontal Line' },
    { label: 'Fibonacci Retracement' },
    { label: 'EURUSD', subtitle: 'Euro vs US Dollar' },
  ];

  const translate = (value: string) => (
    value === 'Horizontal Line' ? 'Línea horizontal' : value
  );

  assert.deepEqual(filterActionSheetActions(actions, 'fibo', translate), [actions[1]]);
  assert.deepEqual(filterActionSheetActions(actions, 'LÍNEA', translate), [actions[0]]);
  assert.deepEqual(filterActionSheetActions(actions, 'euro', translate), [actions[2]]);
});

// Checks that explicit item keys stay stable across filtering while searchable list keys reset per query when needed
test('country identity survives filtering while deferred search frames reset on each query', () => {
  const india = { key: 'IN', label: 'India' };
  assert.equal(actionSheetActionKey(india, 100), actionSheetActionKey(india, 0));
  assert.notEqual(searchableActionListKey(undefined, true, ''), searchableActionListKey(undefined, true, 'ind'));
  assert.notEqual(searchableActionListKey(undefined, true, 'ind'), searchableActionListKey(undefined, true, '29'));
  assert.equal(searchableActionListKey('tools', false, ''), searchableActionListKey('tools', false, 'ind'));
  assert.equal(actionSheetActionKey({ label: 'Trend Line' }, 2), 'Trend Line-2');
});

// Checks that ActionSheet resets scroll position when filtering without remounting the header input and closing the keyboard
test('search resets committed list offsets and preserves the keyboard when the input is in its header', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/ui/components/ActionSheet/ActionSheet.tsx'), 'utf8');
  assert.match(source, /searchableActionListKey\(activeVisualKey, activeSearchable && !scrollSheetChrome, query\)/);
  assert.match(source, /data=\{filteredActions\}\s+extraData=\{query\}/);
  assert.match(source, /useLayoutEffect\(\(\) => \{[\s\S]*?scrollToOffset\(\{ offset: 0, animated: false \}\);[\s\S]*?\}, \[query, visible, activeSearchable, activeDeferOffscreenActions\]\)/);
});

// Checks that surrounding spaces are trimmed and an all-whitespace query returns the original unfiltered array
test('action sheet search trims whitespace and preserves the full list for a blank query', () => {
  const actions = [
    { label: 'Trend Line' },
    { label: 'Fibonacci Retracement' },
  ];

  const translate = (value: string) => value;

  assert.deepEqual(filterActionSheetActions(actions, '  FIBO  ', translate), [actions[1]]);
  assert.strictEqual(filterActionSheetActions(actions, '   ', translate), actions);
});
