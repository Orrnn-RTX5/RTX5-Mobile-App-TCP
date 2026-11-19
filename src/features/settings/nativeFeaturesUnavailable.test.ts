// ============================================================================
// FILE: src/features/settings/nativeFeaturesUnavailable.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit test for the safe fallback stubs used when an over-the-air (OTA)
//   JavaScript update runs on an older native app binary that lacks newer
//   native modules (accelerometer, document picker, photo library, clipboard,
//   file reader, or image manipulator). Ensures they fail gracefully instead
//   of crashing the app at startup.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import * as features from './nativeFeaturesUnavailable';

// Verify every optional native fallback reports unavailable or throws a clear app-update message
test('legacy OTA can load without any optional native capabilities', async () => {
  assert.equal(await features.Accelerometer.isAvailableAsync(), false);
  const subscription = features.Accelerometer.addListener(() => assert.fail('Absent sensor emitted a sample'));
  subscription.remove();
  for (const operation of [features.getDocumentAsync(), features.launchImageLibraryAsync(), features.setStringAsync('report-id')]) {
    await assert.rejects(operation, /newer installed app/);
  }

  assert.throws(() => new features.File('file://attachment'), /newer installed app/);
  assert.throws(() => features.ImageManipulator.manipulate('file://attachment'), /newer installed app/);
});
