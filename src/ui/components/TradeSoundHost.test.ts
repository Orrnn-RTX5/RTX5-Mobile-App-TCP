// ============================================================================
// FILE: src/ui/components/TradeSoundHost.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Verifies FE-P0-11 memory and iOS Thread #0 suspension safety invariants in
//   `TradeSoundHost.tsx`:
//     1. A background `memoryWarning` disarms `pendingProcessRecoveryRef` and
//        defers unmounting to safe foreground return so returning to foreground
//        NEVER spawns a brand-new 30–80 MB WKWebView unless an explicit trade
//        sound is played.
//     2. On low-RAM iOS (`shouldConserveDeviceMemory()`), backgrounding defers
//        unmounting the hidden audio WKWebView to safe foreground idle rather
//        than tearing down JSC/WebKit synchronously on `'background'`.
//     3. Reactive `conserveMemory` flips preserve `pendingIdleUnmountRef` so a
//        deferred unmount cannot be cancelled prematurely.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const source = readFileSync(
  resolve(process.cwd(), 'src/ui/components/TradeSoundHost.tsx'),
  'utf8',
);

test('TradeSoundHost disarms process recovery on background memoryWarning and defers unmount to foreground', () => {
  const memWarningStart = source.indexOf('registerMemoryPressureListener((reason) => {');
  const memWarningEnd = source.indexOf('}), [cancelIdleUnmountTimerOnly', memWarningStart);
  assert.ok(memWarningStart >= 0 && memWarningEnd > memWarningStart, 'expected memoryWarning effect block');
  const memWarningBlock = source.slice(memWarningStart, memWarningEnd);

  assert.match(
    memWarningBlock,
    /if \(reason === 'memoryWarning'\) \{[\s\S]*?readyRef\.current = false;\s*pendingProcessRecoveryRef\.current = false;\s*if \(AppState\.currentState !== 'active'\) \{[\s\S]*?pendingIdleUnmountRef\.current = true;[\s\S]*?return;\s*\}/,
    'background memoryWarning must disarm pendingProcessRecoveryRef and defer unmount via pendingIdleUnmountRef',
  );

  assert.doesNotMatch(
    memWarningBlock,
    /pendingProcessRecoveryRef\.current = true/,
    'memoryWarning must never arm pendingProcessRecoveryRef to respawn a 30-80 MB WKWebView on resume',
  );
});

test('TradeSoundHost defers low-RAM iOS background WebView teardown to safe foreground idle', () => {
  assert.match(
    source,
    /if \(nextState === 'background' && shouldConserveDeviceMemory\(\)\) \{[\s\S]*?pendingProcessRecoveryRef\.current = false;\s*if \(Platform\.OS === 'ios'\) \{[\s\S]*?pendingIdleUnmountRef\.current = true;\s*return;\s*\}/,
    'low-RAM iOS background transition must defer WebView teardown to foreground instead of synchronous unmount',
  );

  assert.match(
    source,
    /if \(pendingIdleUnmountRef\.current\) \{\s*pendingIdleUnmountRef\.current = false;\s*pendingProcessRecoveryRef\.current = false;\s*readyRef\.current = false;\s*stopAudioWebViewBeforeUnmount\(\);\s*setMounted\(false\);\s*return;\s*\}/,
    'foreground return must execute deferred unmount before any process recovery or audio resume',
  );

  assert.match(
    source,
    /if \(pendingIdleUnmountRef\.current\) \{\s*return \(\) => cancelIdleUnmountTimerOnly\(\);\s*\}/,
    'conserveMemory effect must preserve pendingIdleUnmountRef rather than wiping it',
  );
});
