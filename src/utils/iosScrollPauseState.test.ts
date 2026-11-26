import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(
  resolve(process.cwd(), 'src/utils/iosScrollPauseState.ts'),
  'utf8',
);

test('iosScrollPauseState enforces strict iOS-only gating so Android is untouched', () => {
  assert.match(
    source,
    /const isIosRuntime = \(\) => Platform\.OS === 'ios'/,
    'iosScrollPauseState must check Platform.OS === "ios"',
  );
  assert.match(
    source,
    /export function isIosScrollPaused\(\): boolean \{\s*return isIosRuntime\(\) && pausedState;\s*\}/,
    'isIosScrollPaused must always return false on Android and Web',
  );
  assert.match(
    source,
    /export function beginIosScrollPause\(\): void \{\s*if \(!isIosRuntime\(\)\) \{\s*return;\s*\}/,
    'beginIosScrollPause must be a no-op on non-iOS platforms',
  );
  assert.match(
    source,
    /export function endIosScrollPause\(settleMs = DEFAULT_SETTLE_MS\): void \{\s*if \(!isIosRuntime\(\)\) \{\s*return;\s*\}/,
    'endIosScrollPause must be a no-op on non-iOS platforms',
  );
});

test('iosScrollPauseState uses ref-counted tokens, safety watchdog, and clean unmount release', () => {
  assert.match(
    source,
    /SAFETY_WATCHDOG_MS = 2600/,
    'scroll pause must include a bounded safety watchdog so missed momentum-end events cannot strand live feeds',
  );
  assert.match(
    source,
    /activeScrollCount \+= 1;[\s\S]*armWatchdog\(\);[\s\S]*setPausedState\(true\);/,
    'beginIosScrollPause must increment ref-count and arm safety watchdog',
  );
  assert.match(
    source,
    /if \(activeScrollCount > 0\) \{\s*return;\s*\}/,
    'endIosScrollPause must wait until all concurrent scroll tokens are released',
  );
  assert.match(
    source,
    /useEffect\(\(\) => \{\s*return \(\) => \{\s*releaseToken\(\);\s*\};\s*\}, \[releaseToken\]\);/,
    'useIosScrollPauseHandlers must release any held pause token on unmount',
  );
});
