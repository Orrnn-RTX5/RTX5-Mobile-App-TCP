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

// Path utilities for locating the parent repository root (`../../..`).
import path from 'node:path';

// Node's built-in test runner.
import test from 'node:test';

// Resolve the outer workspace root directory above `rtx5-app`.
const repositoryRoot = path.resolve(__dirname, '../../..');

// TEST 1: Root `package.json` scripts forward into `rtx5-app/scripts/android/start-dev-client-usb.js` with `--go`.
test('repository npm entry points start the actual mobile project with Expo Go', () => {
  // Parse the `scripts` block from the outer repository's `package.json`.
  const { scripts } = JSON.parse(readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'));

  // `npm start` launches Expo Go in tunnel mode.
  assert.equal(scripts.start, 'node ./rtx5-app/scripts/android/start-dev-client-usb.js --go --tunnel');

  // `npm run android` launches Expo Go and opens the connected Android device.
  assert.match(scripts.android, /rtx5-app\/scripts\/android\/start-dev-client-usb\.js --go --android/);

  // `npm run start:lan` launches Expo Go on the local Wi-Fi network.
  assert.match(scripts['start:lan'], /--go --lan$/);

  // `npm run open:android` reuses an already-running Metro session without starting a new server.
  assert.match(scripts['open:android'], /--go --reuse-only/);
});

// TEST 2: `START.bat` launches `start-dev-client-usb.js --go` relative to `%~dp0rtx5-app` without hardcoded user paths.
test('Windows launcher supports Wi-Fi without forcing an attached Android device', () => {
  // Read the Windows batch launcher file from the outer repository root.
  const batch = readFileSync(path.join(repositoryRoot, 'START.bat'), 'utf8');

  // Must change working directory to the `rtx5-app` folder relative to the `.bat` file location.
  assert.ok(batch.includes('cd /d "%~dp0rtx5-app"'));

  // Must forward custom CLI arguments (`%*`) to `start-dev-client-usb.js --go`.
  assert.ok(batch.includes('node scripts\\android\\start-dev-client-usb.js --go %*'));

  // Must default to `--go --tunnel` when invoked without custom arguments.
  assert.ok(batch.includes('node scripts\\android\\start-dev-client-usb.js --go --tunnel'));

  // Must not call raw `expo start` directly or contain machine-specific `C:\Users` paths.
  assert.doesNotMatch(batch, /expo start|c:\\Users/i);
});

