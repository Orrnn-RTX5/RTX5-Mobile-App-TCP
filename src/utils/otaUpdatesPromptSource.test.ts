/**
 * ============================================================================
 * FILE: src/utils/otaUpdatesPromptSource.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This is a static source-code contract test that verifies `otaUpdates.ts` and
 * `OtaUpdateModal.tsx` use the custom in-app modal prompt (never a blocking
 * native `Alert.alert`), run on both Android and iOS (`Platform.OS !== 'web'`),
 * expose download progress, and use React Native's built-in `Pressable` inside
 * `OtaUpdateModal` so the install button remains tappable even in recovery states.
 *
 * UI NOTE:
 * This is a Node test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import readFileSync to inspect source files on disk.
import { readFileSync } from 'node:fs';

// Import dirname and resolve to compute paths relative to this test file.
import { dirname, resolve } from 'node:path';

// Import the built-in Node test runner function.
import test from 'node:test';

// Import fileURLToPath to convert `import.meta.url` to a filesystem path.
import { fileURLToPath } from 'node:url';

// Resolve the directory containing this test file (`src/utils`).
const currentDir = dirname(fileURLToPath(import.meta.url));

// Read `otaUpdates.ts` and `OtaUpdateModal.tsx` source texts.
const otaSource = readFileSync(resolve(currentDir, 'otaUpdates.ts'), 'utf8');

const modalSource = readFileSync(
  resolve(currentDir, '../ui/components/OtaUpdateModal.tsx'),
  'utf8',
);

// Verify the OTA update controller and modal source contracts.
test('ota update prompt waits for user install and exposes download progress', () => {
  assert.match(otaSource, /Updates\.useUpdates\(\)/);
  assert.match(otaSource, /Platform\.OS !== 'web'/);
  assert.doesNotMatch(otaSource, /Platform\.OS === 'ios'/);
  assert.match(otaSource, /downloadProgress/);
  assert.match(otaSource, /OTA_ACTIVE_RETRY_LIMIT/);
  assert.match(otaSource, /updateState\.isUpdatePending/);
  assert.match(otaSource, /checkForUpdateAsync/);
  assert.match(otaSource, /fetchUpdateAsync/);
  assert.doesNotMatch(otaSource, /Alert\.alert/);
  assert.match(modalSource, /Install latest version/);
  assert.match(modalSource, /Update available/);
  assert.doesNotMatch(modalSource, /Update \$\{targetVersion\} available/);
  assert.match(modalSource, /progressPercent/);

  // RN Pressable so install stays tappable after crashes (no FastPressable import).
  assert.match(modalSource, /from 'react-native'/);
  assert.match(modalSource, /<Pressable[\s\S]*onPress=\{handlePress\}/);
  assert.doesNotMatch(modalSource, /from '\.\/FastPressable'|from "\.\/FastPressable"/);
  assert.match(modalSource, /presentationStyle="overFullScreen"/);
  assert.match(modalSource, /minHeight: 52/);
});
