/*
 * ============================================================================
 * FILE: startupDiagnosticsSource.test.ts
 * ============================================================================
 * WHAT THIS FILE IS
 *   A test file. It is NOT part of the app that runs on the phone. It runs on
 *   the developer's computer (with the Node.js test runner) to catch mistakes
 *   before the app is released.
 *
 * WHAT IT CHECKS
 *   When the app starts, it writes a "startup diagnostic" log: a short list of
 *   facts about this build (which version, which update channel, which server).
 *   Those facts are how we find out later WHICH build a user was running when
 *   something went wrong. This test makes sure nobody removes them by mistake.
 *
 * HOW IT WORKS
 *   This is a "source test". It does not run the app code. It opens other
 *   files as plain text and checks that certain words are (or are not) inside.
 *     - assert.match(text, /words/)        passes when the words ARE in the text.
 *     - assert.doesNotMatch(text, /words/) passes when the words are NOT there.
 *   The text between the two slashes is a "regular expression" (a search
 *   pattern). A backslash before a character, like \( or \. , means "search
 *   for this exact character".
 *
 * FILES IT READS
 *   - src/utils/startupDiagnostics.ts  (builds the startup log)
 *   - app.config.js                    (app settings used when building)
 *   - fingerprint.config.js            (decides when a new native build is needed)
 * ============================================================================
 */

// "assert" has the check functions. A failed check makes the test fail.
import assert from 'node:assert/strict';

// readFileSync reads a whole file from disk and gives back its content.
import { readFileSync } from 'node:fs';

// resolve joins folder and file names into one full path.
import { resolve } from 'node:path';

// "test" registers one test: a name plus the function that does the checks.
import test from 'node:test';

// Small helper: give it a path inside the project, get the file back as text.
// process.cwd() is the folder the tests are started from (the project root).
// 'utf8' means "read it as normal text".
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// The one test in this file. The text is the name shown in the test report.
test('startup diagnostics expose OTA/build/environment identifiers', () => {
  // Read the three files we want to check, each as one long piece of text.
  const source = readSource('src/utils/startupDiagnostics.ts');
  const appConfig = readSource('app.config.js');
  const fingerprintConfig = readSource('fingerprint.config.js');

  // ---- Part 1: the startup log must contain every one of these facts -------
  // Which environment the build is for (for example development or production).
  assert.match(source, /environment:/);

  // The app version number that the user can see.
  assert.match(source, /appDisplayVersion:/);

  // The "runtime version": tells which over-the-air (OTA) updates fit this build.
  assert.match(source, /runtimeVersion:/);

  // The update channel this build listens to for OTA updates.
  assert.match(source, /channel:/);

  // The web address the app downloads OTA updates from.
  assert.match(source, /updatesUrl:/);

  // The id of the OTA update that is running right now.
  assert.match(source, /updateId:/);

  // True when the app runs the code shipped inside the install, not a downloaded update.
  assert.match(source, /isEmbeddedLaunch:/);

  // The address of the main backend server the app talks to.
  assert.match(source, /apiBaseUrl:/);

  // The address of the server that lists the available brokers.
  assert.match(source, /brokerDirectoryBaseUrl:/);

  // The id of the exact code version (git commit) this build was made from.
  assert.match(source, /gitCommitSha:/);

  // Whether the code had unsaved (uncommitted) changes when the build was made.
  assert.match(source, /gitDirty:/);

  // ---- Part 2: app.config.js must really provide those facts ---------------
  // The commit id must come from the resolveGitCommitSha() helper.
  assert.match(appConfig, /gitCommitSha: resolveGitCommitSha\(\)/);

  // The commit id is cut to its first 12 characters, so it stays short.
  assert.match(appConfig, /\.slice\(0, 12\)/);

  // On the cloud build service (EAS) the build is made from a clean copy of
  // the code, so "dirty" must be reported as 'false' there.
  // [\s\S]* means "any text in between, also across many lines".
  assert.match(appConfig, /if \(process\.env\.EAS_BUILD_GIT_COMMIT_HASH\) \{[\s\S]*return 'false'/);

  // The environment name must be read from this setting.
  assert.match(appConfig, /process\.env\.EXPO_PUBLIC_APP_ENV/);

  // The backend address must be passed into the app settings.
  assert.match(appConfig, /apiBaseUrl:/);

  // ---- Part 3: fingerprint.config.js must skip two noisy inputs ------------
  // The "fingerprint" decides if a new native build is needed. These two skips
  // stop it from changing when only scripts or extra settings change.
  assert.match(fingerprintConfig, /PackageJsonAndroidAndIosScriptsIfNotContainRun/);
  assert.match(fingerprintConfig, /ExpoConfigExtraSection/);

  // ---- Part 4: security check ---------------------------------------------
  // The startup log must never mention these secret keys. If it did, a secret
  // could end up in a log file where other people can read it.
  assert.doesNotMatch(source, /FEED_BROKER_TOKEN|SENTRY_AUTH_TOKEN/);
});
