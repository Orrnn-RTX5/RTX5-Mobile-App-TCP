// =============================================================================
// FILE: src/config/appDisplayVersion.test.ts
//
// WHAT THIS FILE DOES
//   An automatic test for appDisplayVersion.ts. It makes sure the app shows
//   the right version number.
//
// HOW TO RUN IT
//   node ./scripts/run-tsx-cli.js --test src/config/appDisplayVersion.test.ts
//
// IMPORTANT
//   When you release a new version, change '1.1.62' here AND in
//   appDisplayVersion.ts. Otherwise this test fails.
// =============================================================================

// "assert" holds the check functions. The "strict" kind compares with ===,
// so the text '1' and the number 1 are NOT treated as equal.
import assert from 'node:assert/strict';

// "test" is Node's built-in test runner. Each test(...) call is one test case.
import test from 'node:test';

// The two things we want to check, taken from the file under test.
import { APP_DISPLAY_VERSION, resolveAppDisplayVersion } from './appDisplayVersion';

// One test case. The text is the name printed in the test report.
// "OTA-visible" means: the version people should see after an over-the-air
// (OTA) update, not the older version stored in the installed app.
test('app display version is the OTA-visible app version', () => {
  // The version constant must be exactly '1.11.16'.
  assert.equal(APP_DISPLAY_VERSION, '1.11.16');

  // Even if the installed app reports an older version ('1.1.19'),
  // we still show our own version.
  assert.equal(resolveAppDisplayVersion('1.1.19'), '1.11.16');

  // An empty fallback also gives our own version.
  assert.equal(resolveAppDisplayVersion(''), '1.11.16');
});
