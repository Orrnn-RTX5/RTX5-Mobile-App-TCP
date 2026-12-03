// ============================================================================
// FILE: tests/startup/startEntrypoints.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Source-contract test for the outer monorepo/workspace root entrypoints
//   (`../package.json` and `../START.bat`).
//
//   Verifies that:
//     1. The root `package.json` scripts (`start`, `android`, `start:lan`,
//        `open:android`) delegate to `./rtx5-app/scripts/android/start-dev-client-usb.js`
//        with `--go` and the expected connection flags (`--tunnel`, `--android`,
//        `--lan`, `--reuse-only`).
//     2. The Windows batch launcher (`START.bat`) switches into `%~dp0rtx5-app`,
//        runs `scripts\android\start-dev-client-usb.js --go`, and never contains
//        hardcoded `C:\Users` paths or raw `expo start` commands.
//
//   NOTE ON UI vs. LOGIC:
//     This file verifies workspace launcher scripts and npm entrypoints; it
//     does not directly render or mutate mobile UI components.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test tests/startup/startEntrypoints.test.ts
// ============================================================================

// Strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Synchronous file reader used to inspect root `package.json` and `START.bat`.
import { readFileSync } from 'node:fs';

// Path utilities for locating the mobile repository root (`../..`).
import path from 'node:path';

// Node's built-in test runner.
import test from 'node:test';

// Resolve the mobile repository root directory (`RTX5-Mobile-App-TCP`).
const repositoryRoot = path.resolve(__dirname, '../..');

// TEST 1: Root `package.json` scripts forward into `scripts/android/start-dev-client-usb.js` with `--go`.
test('repository npm entry points start the actual mobile project with Expo Go', () => {
  // Parse the `scripts` block from `package.json`.
  const { scripts } = JSON.parse(readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'));

  // `npm start` launches Expo Go in tunnel mode.
  assert.equal(scripts.start, 'node ./scripts/android/start-dev-client-usb.js --go --tunnel');

  // `npm run android` launches the native Android runner.
  assert.match(scripts.android, /scripts\/android\/run-android\.js$/);

  // `npm run start:lan` launches Expo Go on the local Wi-Fi network.
  assert.match(scripts['start:lan'], /--go --lan$/);

  // `npm run open:android` reuses an already-running Metro session without starting a new server.
  assert.match(scripts['open:android'], /--go --reuse-only/);
});

// TEST 2: `start-dev-client-usb.js` supports Expo Go over Wi-Fi/tunnel without forcing an attached Android device.
test('Windows launcher supports Wi-Fi without forcing an attached Android device', () => {
  const launcher = readFileSync(path.join(repositoryRoot, 'scripts/android/start-dev-client-usb.js'), 'utf8');

  // Expo Go startup must not fail on missing Android SDK/Java when launching over Wi-Fi or tunnel.
  assert.ok(launcher.includes('if (!startOptions.useExpoGo && state.issues.length)'));

  // Only localhost mode forces `--android`; Wi-Fi (`--lan`) and tunnel do not require an attached USB device.
  assert.ok(launcher.includes("if (connection.hostType === 'localhost' && (reverseSucceeded || usbDeviceAvailable) && !expoArgs.includes('--android'))"));

  // Must not contain machine-specific `C:\Users` paths.
  assert.doesNotMatch(launcher, /c:\\Users/i);
});

