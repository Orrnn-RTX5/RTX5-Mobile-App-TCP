// ============================================================================
// FILE: tests/startup/terminalQr.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `scripts/android/terminalQr.js` (`watchStartupQr` and
//   `printProjectQr`).
//
//   Verifies how the startup script renders a scannable Expo Go QR code in the
//   developer's terminal UI once Metro and the Android bundle are ready:
//     1. `watchStartupQr`: Polls the local Metro manifest until Metro is live,
//        ignores temporary loopback (`127.0.0.1`), LAN IP (when waiting for a
//        tunnel), or wrong-runtime (`native-fingerprint`) states, pre-warms the
//        Android JS bundle (`prepare`) so scanning does not hang on first load,
//        and then prints the final `exp://example.exp.direct` QR code exactly once.
//     2. `printProjectQr`: Renders the visual Unicode block QR code (`[█▀▄]`),
//        the `"Scan this QR in Expo Go"` banner, and the `Project URL:` line in
//        the terminal output even when `stdout` is piped/redirected (such as IDE
//        task runners where Expo CLI normally suppresses its built-in QR code).
// ============================================================================

// Strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Synchronous child-process runner used to test `printProjectQr` with redirected (non-TTY) stdout.
import { spawnSync } from 'node:child_process';

// Import the startup QR watcher under test.
const { watchStartupQr } = require('../../scripts/android/terminalQr');

// Helper factory that builds a mock Expo manifest for the current project root with `hostUri` and `runtimeVersion`.
const manifest = (hostUri: string, runtimeVersion = 'exposdk:54.0.0') => ({
  runtimeVersion,
  extra: { expoClient: { hostUri, _internal: { projectRoot: process.cwd() } } },
});

// TEST 1: `watchStartupQr` waits until the tunnel address and Expo Go runtime are ready, pre-warms the bundle, and prints once.
test('fresh startup waits through unavailable/local addresses and prints the final tunnel QR once', async () => {
  // Counts how many manifest poll requests `watchStartupQr` has made.
  let requests = 0;

  // Tracks whether `prepare` (Android bundle pre-warming) completed before `print` was called.
  let prepared = false;

  // Collects every URL passed to `print`.
  const urls: string[] = [];

  // Sequence of 5 polled states:
  //   1. `null` -> Metro not listening yet (throws)
  //   2. `127.0.0.1:8081` -> loopback address (ignored for `hostType: 'tunnel'`)
  //   3. `192.168.0.101:8081` -> LAN IP (ignored while waiting for tunnel domain)
  //   4. `example.exp.direct` with `'native-fingerprint'` -> wrong runtime for Expo Go
  //   5. `example.exp.direct` with `'exposdk:54.0.0'` -> valid tunnel manifest!
  const samples = [null, manifest('127.0.0.1:8081'), manifest('192.168.0.101:8081'),
    manifest('example.exp.direct', 'native-fingerprint'), manifest('example.exp.direct')];
  await new Promise<void>((resolve, reject) => {
    // Fail the test if the QR is not printed within 2 seconds.
    const deadline = setTimeout(() => { stop(); reject(new Error('QR never appeared')); }, 2000);

    // Start polling every 2ms for a tunnel Expo Go manifest on port 8081.
    const stop = watchStartupQr({ port: 8081, hostType: 'tunnel', useExpoGo: true,
      projectRoot: process.cwd(), sdkVersion: 'exposdk:54.0.0', intervalMs: 2,
      readManifest: async () => {
        const value = samples[requests++];
        if (!value) throw new Error('Metro is not ready');
        return value;
      },

      // Simulate pre-warming the Android JS bundle before showing the QR in the terminal UI.
      prepare: async () => { prepared = true; },

      // Called when the QR code is ready to be displayed in the terminal UI.
      print: (url: string) => {
        assert.equal(prepared, true, 'bundle must be prepared before presenting the QR');
        urls.push(url); clearTimeout(deadline); resolve();
      },
    });
  });

  // Verify the tunnel URL was printed exactly once after all 5 poll samples.
  assert.deepEqual(urls, ['exp://example.exp.direct']);
  assert.equal(requests, 5);
});

// TEST 2: `printProjectQr` outputs the banner, Unicode QR blocks, and project URL even when stdout is redirected (non-TTY).
test('QR is present in redirected terminal output, where Expo suppresses its own QR', () => {
  // Spawn a child Node process whose stdout is a pipe (`encoding: 'utf8'`), simulating an IDE task terminal.
  const result = spawnSync(process.execPath, ['-e',
    "require('./scripts/android/terminalQr').printProjectQr('exp://example.exp.direct')"],
  { cwd: process.cwd(), encoding: 'utf8' });

  // Process must exit cleanly with code 0.
  assert.equal(result.status, 0, result.stderr);

  // Terminal UI output must include the human-readable heading.
  assert.match(result.stdout, /Scan this QR in Expo Go/);

  // Terminal UI output must contain the rendered Unicode block characters forming the visual QR matrix.
  assert.match(result.stdout, /[█▀▄]/);

  // Terminal UI output must include the plain-text fallback `exp://` URL.
  assert.match(result.stdout, /Project URL: exp:\/\/example\.exp\.direct/);
});

