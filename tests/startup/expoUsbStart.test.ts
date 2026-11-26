// ============================================================================
// FILE: tests/startup/expoUsbStart.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `scripts/expoStartOptions.js` (`createExpoStartOptions` and
//   `selectConnectionOptions`).
//
//   Verifies the startup configuration logic that prepares CLI flags and
//   environment variables before launching Expo / Metro:
//     1. Automatic Connection Selection: Uses `--localhost` when an Android
//        phone is attached over USB, or falls back to `--lan` and selects the
//        machine's active Wi-Fi IPv4 address (`REACT_NATIVE_PACKAGER_HOSTNAME`),
//        ignoring VPN/link-local (`Tailscale`) and wired (`Ethernet`) adapters.
//     2. Explicit Overrides: Respects user-supplied `--lan`, `--localhost`,
//        `--tunnel`, `--host`, and `REACT_NATIVE_PACKAGER_HOSTNAME` values.
//     3. Runtime & Offline Defaults: Forces `RTX5_FORCE_RUNTIME_VERSION` to
//        `exposdk:<sdkVersion>` and `EXPO_OFFLINE=1` for local Expo Go startup
//        (or `EXPO_OFFLINE=0` when using `--tunnel`), while leaving native
//        `--dev-client` builds untouched.
//     4. Argument Validation: Validates port numbers (`1..65535`) and rejects
//        conflicting flags (`--go` + `--dev-client`, or `--offline` + `--tunnel`).
//
//   NOTE ON UI vs. LOGIC:
//     This file tests pure CLI configuration and network-interface selection
//     logic; it does not directly render or mutate mobile UI components.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test tests/startup/expoUsbStart.test.ts
// ============================================================================

// Strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Import the startup option parser and connection selector under test.
const { createExpoStartOptions, selectConnectionOptions } = require('../../scripts/expoStartOptions');

// TEST 1: Without a USB device, select `--lan` and pick the Wi-Fi IPv4 address; with a USB device, select `--localhost`.
test('Wi-Fi startup uses LAN without a connected USB device and avoids VPN/Ethernet addresses', () => {
  // Simulated `os.networkInterfaces()` map with VPN (Tailscale link-local), wired Ethernet, and Wi-Fi adapters.
  const interfaces = {
    Tailscale: [{ family: 'IPv4', internal: false, address: '169.254.83.107' }],
    Ethernet: [{ family: 'IPv4', internal: false, address: '192.168.1.19' }],
    WiFi: [{ family: 'IPv4', internal: false, address: '192.168.0.101' }],
  };

  // When `usbDeviceAvailable` is `false`, `selectConnectionOptions` switches to LAN and binds to the Wi-Fi IP.
  const options = selectConnectionOptions(createExpoStartOptions(['--go'], {}, '54.0.0'), false, interfaces);
  assert.equal(options.hostArg, '--lan');
  assert.equal(options.env.REACT_NATIVE_PACKAGER_HOSTNAME, '192.168.0.101');

  // When `usbDeviceAvailable` is `true`, `selectConnectionOptions` chooses `--localhost` for ADB reverse forwarding.
  assert.equal(selectConnectionOptions(createExpoStartOptions(['--go'], {}, '54.0.0'), true, interfaces).hostArg, '--localhost');
});

// TEST 2: Explicit host flags and `REACT_NATIVE_PACKAGER_HOSTNAME` are never overwritten by automatic detection.
test('explicit LAN, localhost, tunnel and hostname settings win over automatic detection', () => {
  // Iterate through every supported explicit host flag format.
  for (const args of [['--lan'], ['--localhost'], ['--tunnel'], ['--host', 'lan'], ['--host=tunnel']]) {
    const options = selectConnectionOptions(createExpoStartOptions(['--go', ...args],
      { REACT_NATIVE_PACKAGER_HOSTNAME: '192.168.1.20' }, '54.0.0'), true, {});

    // `hostArg` is `null` because the host flag is already present in `startOptions.args`.
    assert.equal(options.hostArg, null);

    // Caller-provided `REACT_NATIVE_PACKAGER_HOSTNAME` remains intact.
    assert.equal(options.env.REACT_NATIVE_PACKAGER_HOSTNAME, '192.168.1.20');
  }
});

// TEST 3: `--go` configures the Expo SDK runtime version, offline mode by default, port 8081, and `['start', '--go']`.
test('Expo Go starts with an SDK runtime and offline local metadata', () => {
  const options = createExpoStartOptions(['--go'], {}, '54.0.0');

  // Forces `app.config` to emit `exposdk:54.0.0` instead of computing a native build fingerprint.
  assert.equal(options.env.RTX5_FORCE_RUNTIME_VERSION, 'exposdk:54.0.0');

  // Enables offline mode so slow/unreachable Expo API calls do not stall local startup.
  assert.equal(options.env.EXPO_OFFLINE, '1');

  // Defaults Metro to port 8081.
  assert.equal(options.port, 8081);

  // Produces the CLI argument list for `expo start --go`.
  assert.deepEqual(options.args, ['start', '--go']);
});

// TEST 4: `--dev-client` leaves runtime version and offline env vars unset so custom native builds use their fingerprint.
test('native development clients retain the native fingerprint configuration', () => {
  const options = createExpoStartOptions(['--dev-client'], {}, '54.0.0');
  assert.equal(options.env.RTX5_FORCE_RUNTIME_VERSION, undefined);
  assert.equal(options.env.EXPO_OFFLINE, undefined);
  assert.deepEqual(options.args, ['start', '--dev-client']);
});

// TEST 5: Pre-existing `env` properties are respected and copied into a fresh object without mutating the input `env`.
test('explicit runtime and network settings are preserved without mutating the input', () => {
  const env = { RTX5_FORCE_RUNTIME_VERSION: 'custom-dev-runtime', EXPO_OFFLINE: '0' };
  const options = createExpoStartOptions(['--go'], env, '54.0.0');

  // Values match the caller's explicit overrides.
  assert.deepEqual(options.env, env);

  // `options.env` is a shallow clone, not the same object reference.
  assert.notEqual(options.env, env);
});

// TEST 6: Tunnel mode keeps online services enabled (`EXPO_OFFLINE='0'`), `--offline` works with `--localhost`, and `--offline` + `--tunnel` throws.
test('tunnels can use online services, while offline USB can select localhost', () => {
  // All three tunnel flag forms default `EXPO_OFFLINE` to `'0'`.
  assert.equal(createExpoStartOptions(['--go', '--tunnel'], {}, '54.0.0').env.EXPO_OFFLINE, '0');
  assert.equal(createExpoStartOptions(['--go', '-tunnel'], {}, '54.0.0').env.EXPO_OFFLINE, '0');
  assert.deepEqual(createExpoStartOptions(['--go', '-tunnel'], {}, '54.0.0').args, ['start', '--go', '--tunnel']);
  assert.equal(createExpoStartOptions(['--go', '--tunnel=expo'], {}, '54.0.0').env.EXPO_OFFLINE, '0');
  assert.equal(createExpoStartOptions(['--go', '--host', 'tunnel'], {}, '54.0.0').env.EXPO_OFFLINE, '0');
  assert.equal(createExpoStartOptions(['--go', '--host=tunnel'], {}, '54.0.0').env.EXPO_OFFLINE, '0');

  // `--localhost --offline` sets `EXPO_OFFLINE='1'`, marks `hasExplicitHost=true`, and strips `--offline` from `args`.
  const local = createExpoStartOptions(['--go', '--localhost', '--offline'], {}, '54.0.0');
  assert.equal(local.env.EXPO_OFFLINE, '1');
  assert.equal(local.hasExplicitHost, true);
  assert.deepEqual(local.args, ['start', '--go', '--localhost']);

  // Tunnel mode requires network access, so combining `--offline` and `--tunnel` throws an error.
  assert.throws(() => createExpoStartOptions(['--go', '--offline', '--tunnel'], {}, '54.0.0'));
});

// TEST 7: Port numbers are parsed from `--port`, `--port=`, or `RCT_METRO_PORT`, and invalid ports or conflicting flags throw.
test('ADB uses the chosen Metro port and invalid startup arguments are rejected', () => {
  // Separate `--port 8082` argument.
  assert.equal(createExpoStartOptions(['--go', '--port', '8082'], {}, '54.0.0').port, 8082);

  // Inline `--port=8082` argument.
  assert.equal(createExpoStartOptions(['--go', '--port=8082'], {}, '54.0.0').port, 8082);

  // Fallback to `RCT_METRO_PORT` environment variable.
  assert.equal(createExpoStartOptions(['--go'], { RCT_METRO_PORT: '8083' }, '54.0.0').port, 8083);

  // Non-numeric port string must throw.
  assert.throws(() => createExpoStartOptions(['--go', '--port', 'not-a-port'], {}, '54.0.0'));

  // Out-of-range port `0` must throw.
  assert.throws(() => createExpoStartOptions(['--go', '--port', '0'], {}, '54.0.0'));

  // Passing both `--go` and `--dev-client` simultaneously must throw.
  assert.throws(() => createExpoStartOptions(['--go', '--dev-client'], {}, '54.0.0'));
});

