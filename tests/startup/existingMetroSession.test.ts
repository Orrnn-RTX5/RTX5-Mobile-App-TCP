// ============================================================================
// FILE: tests/startup/existingMetroSession.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `scripts/android/existingMetroSession.js` (`readMetroManifest`,
//   `reuseMetroSession`, and `androidProjectIntent`).
//
//   Verifies how the startup launcher safely detects and reuses an already-running
//   Metro bundler session instead of crashing on an occupied port or opening a
//   stale/wrong app on the developer's phone:
//     1. Retries transient manifest timeouts (up to 3 attempts) while Metro is busy
//        bundling, and prints a clear recovery message if timeouts persist.
//     2. Fails fast without retrying on HTTP 500 or malformed JSON responses.
//     3. Resolves the real LAN `hostUri` via `/_expo/link?platform=android&choice=expo-go`
//        when a local `127.0.0.1` check causes Expo to report loopback.
//     4. Reuses Wi-Fi (LAN) and Tunnel Expo Go sessions by printing the project QR
//        code in the terminal UI (`onLanReuse`) without requiring USB/ADB.
//     5. Rejects existing Metro servers that belong to another project, use a
//        native build runtime instead of the Expo Go SDK runtime, advertise an
//        inactive/disconnected network interface, or mismatch LAN vs. Tunnel mode.
//     6. Launches the app on a USB-connected Android device via `adb shell am start`
//        (opening either Expo Go `host.exp.exponent` or the custom dev client
//        `com.rtx5.app` on the phone screen) only when Metro and ADB reverse
//        port forwarding are both healthy.
//
//   NOTE ON UI vs. LOGIC:
//     Most checks here are startup/network validation logic. The parts that
//     directly affect what the developer sees are:
//       - `onLanReuse`: triggers rendering the scannable QR code in the terminal UI.
//       - `open` / `androidProjectIntent`: sends an Android `VIEW` intent over ADB
//         to bring Expo Go or the RTX5 development client to the foreground on the
//         phone's screen.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test tests/startup/existingMetroSession.test.ts
// ============================================================================

// Strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Load the Metro session probing, manifest reading, and Android intent helpers under test.
const {
  androidProjectIntent,
  reuseMetroSession,
  readMetroManifest,
  sameProjectRoot,
  parseLauncherFlags,
  parseListeningPidsFromNetstat,
  stopProcessOnPort,
} = require('../../scripts/android/existingMetroSession');

// Helper factory that builds a fake Expo Go manifest for the current `projectRoot` and given `hostUri`.
const lanManifest = (hostUri = '192.168.0.101:8081') => ({
  // Matches the Expo Go SDK 54 runtime string expected by the tests.
  runtimeVersion: 'exposdk:54.0.0',

  // Nested Expo client metadata containing the server `hostUri` and owning `projectRoot`.
  extra: { expoClient: { hostUri, _internal: { projectRoot: process.cwd() } } },
});

// TEST 1: When Metro is temporarily busy building a bundle, manifest timeouts are retried and the session is still reused.
test('a busy Metro manifest retries timeouts and still reuses the verified project', async () => {
  // Count total HTTP manifest fetch attempts made by `readMetroManifest`.
  let requests = 0;

  // Count how many times the `onRetry` callback is invoked.
  let retries = 0;

  // Capture the `exp://...` URL passed to `onLanReuse` (which prints the QR in the terminal UI).
  let url = '';

  // Wrap `readMetroManifest` with a mocked `fetchManifest` that times out twice before succeeding on attempt 3.
  const readManifest = (port: number) => readMetroManifest(port, {
    fetchManifest: async (address: string, options: { signal: AbortSignal }) => {
      // Must query the local loopback address for port 8081.
      assert.equal(address, 'http://127.0.0.1:8081/');

      // Must pass an AbortSignal so hung manifest requests time out cleanly.
      assert.ok(options.signal);
      requests += 1;

      // Simulate a timeout on attempts 1 and 2.
      if (requests < 3) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');

      // Succeed on attempt 3 with a valid LAN manifest.
      return { ok: true, json: async () => lanManifest() };
    },

    // Record each retry notification.
    onRetry: () => { retries += 1; },
  });

  // Verify `reuseMetroSession` returns `true` once the 3rd attempt returns the verified manifest.
  assert.equal(await reuseMetroSession({
    port: 8081, useExpoGo: true, lan: true, projectRoot: process.cwd(),
    sdkVersion: 'exposdk:54.0.0', probe: async () => true, readManifest,
    onLanReuse: (value: string) => { url = value; },
  }), true);

  // 3 total fetch attempts (2 timeouts + 1 success).
  assert.equal(requests, 3);

  // 2 retry callbacks triggered between attempts.
  assert.equal(retries, 2);

  // Terminal QR callback received the expected LAN Expo Go deep link.
  assert.equal(url, 'exp://192.168.0.101:8081');
});

// TEST 2: If Metro keeps timing out across all 3 attempts, report the port and how to restart it.
test('persistent manifest timeouts report the Metro port and recovery command', async () => {
  // Track the number of attempted fetches before giving up.
  let requests = 0;

  // Expect `readMetroManifest` on port 8082 to reject with an actionable error naming the port, 3 attempts, Ctrl+C, and `npx expo start`.
  await assert.rejects(readMetroManifest(8082, {
    fetchManifest: async () => {
      requests += 1;
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    },
  }), /port 8082.*3 attempts.*Ctrl\+C.*npx expo start/);

  // Confirm all 3 attempts were exhausted before rejecting.
  assert.equal(requests, 3);
});

// TEST 3: Non-timeout HTTP errors (like 500) and invalid JSON fail immediately without wasting retries.
test('manifest HTTP and JSON failures are reported without retrying unrelated errors', async () => {
  // Count requests during the HTTP 500 failure test.
  let requests = 0;

  // Simulate an HTTP 500 response from Metro.
  await assert.rejects(readMetroManifest(8081, {
    fetchManifest: async () => { requests += 1; return { ok: false, status: 500 }; },
  }), /manifest \(500\)/);

  // Must not retry non-timeout HTTP errors.
  assert.equal(requests, 1);

  // Simulate a corrupt JSON body and verify the JSON parse error surfaces directly.
  await assert.rejects(readMetroManifest(8081, {
    fetchManifest: async () => ({ ok: true, json: async () => { throw new SyntaxError('invalid manifest'); } }),
  }), /invalid manifest/);
});

// TEST 4: When querying `127.0.0.1` causes Expo to put `127.0.0.1` in `hostUri`, `readMetroManifest` resolves the real LAN IP via `/_expo/link`.
test('local manifest checks use the advertised LAN address instead of the loopback request host', async () => {
  // Record every URL requested by `readMetroManifest`.
  const requests: string[] = [];
  const manifest = await readMetroManifest(8081, {
    fetchManifest: async (url: string, options: { redirect?: string }) => {
      requests.push(url);

      // First request to `/`: Expo echoes the loopback Host header (`127.0.0.1:8081`).
      if (url.endsWith('/')) return { ok: true, json: async () => lanManifest('127.0.0.1:8081') };

      // Second request to `/_expo/link`: must use `redirect: 'manual'` so Node reads the `Location` header instead of following `exp://`.
      assert.equal(options.redirect, 'manual', 'never follow the Expo Go deep link');

      // Return the 307 redirect containing the server's actual LAN IP (`192.168.0.101:8081`).
      return { status: 307, headers: new Headers({ location: 'exp://192.168.0.101:8081' }) };
    },
  });

  // Verify `hostUri` was rewritten from `127.0.0.1:8081` to the real LAN address `192.168.0.101:8081`.
  assert.equal(manifest.extra.expoClient.hostUri, '192.168.0.101:8081');

  // Verify the rest of the manifest metadata (`projectRoot`) is preserved intact.
  assert.equal(manifest.extra.expoClient._internal.projectRoot, process.cwd());

  // Verify the exact two-step request sequence.
  assert.deepEqual(requests, ['http://127.0.0.1:8081/',
    'http://127.0.0.1:8081/_expo/link?platform=android&choice=expo-go']);
});

// TEST 5: Wi-Fi (LAN) mode reuses the running Expo Go server and outputs the QR URL without needing USB/ADB.
test('Wi-Fi reuses its Expo Go server without requiring ADB or USB forwarding', async () => {
  // Holds the URL emitted to `onLanReuse` for terminal QR rendering.
  let url = '';
  assert.equal(await reuseMetroSession({
    port: 8081, useExpoGo: true, reverseSucceeded: false, lan: true,
    projectRoot: process.cwd(), sdkVersion: 'exposdk:54.0.0', lanHost: '192.168.0.101',
    probe: async () => true, readManifest: async () => lanManifest(),

    // `open` launches the Android app via USB ADB intent; Wi-Fi reuse must never call it.
    open: () => assert.fail('Wi-Fi must not require an Android USB intent'),
    onLanReuse: (value: string) => { url = value; },
  }), true);

  // Confirm the LAN `exp://` URL was forwarded to the terminal QR handler.
  assert.equal(url, 'exp://192.168.0.101:8081');
});

// TEST 6: Wi-Fi reuse refuses manifests bound to localhost, a different NIC IP, a native runtime, or another project folder.
test('Wi-Fi rejects stale localhost, wrong adapter, project and native runtime manifests', async () => {
  // Base options expecting a LAN server at `192.168.0.101` for the current project and Expo Go SDK 54.
  const options = { port: 8081, lan: true, projectRoot: process.cwd(),
    sdkVersion: 'exposdk:54.0.0', lanHost: '192.168.0.101', probe: async () => true };

  // Loopback (`127.0.0.1`, `localhost`) or a wrong network adapter (`192.168.1.19`) must be rejected.
  for (const host of ['127.0.0.1:8081', 'localhost:8081', '192.168.1.19:8081']) {
    await assert.rejects(reuseMetroSession({ ...options,
      readManifest: async () => lanManifest(host) }), /selected Wi-Fi address/);
  }

  // A server running a custom native build fingerprint must be rejected when starting Expo Go.
  await assert.rejects(reuseMetroSession({ ...options,
    readManifest: async () => ({ ...lanManifest(), runtimeVersion: 'native-fingerprint' }) }), /native runtime/);

  // A server started from a different repository directory must be rejected.
  await assert.rejects(reuseMetroSession({ ...options,
    readManifest: async () => ({ extra: { expoClient: { _internal: { projectRoot: '/another-project' } } } }) }), /does not belong/);
});

// TEST 7: If the laptop disconnects from Wi-Fi (`192.168.0.101`) while Ethernet (`192.168.1.19`) remains active,
// refuse to print a dead QR code for the disconnected Wi-Fi IP.
test('disconnecting Wi-Fi cannot reuse a QR for its old address when Ethernet stays connected', async () => {
  // Only `192.168.1.19` is currently active in `lanAddresses`.
  const options = { port: 8081, lan: true, useExpoGo: true, projectRoot: process.cwd(),
    sdkVersion: 'exposdk:54.0.0', lanAddresses: ['192.168.1.19'], probe: async () => true };

  // Stale manifest advertising `192.168.0.101:8081` is no longer in `lanAddresses` and must reject without printing a QR.
  await assert.rejects(reuseMetroSession({ ...options,
    readManifest: async () => lanManifest('192.168.0.101:8081'),
    onLanReuse: () => assert.fail('must not print an unreachable QR'),
  }), /network address is no longer active/);

  // When the manifest advertises the active `192.168.1.19:8081` interface, reuse succeeds and prints its QR URL.
  let url = '';
  assert.equal(await reuseMetroSession({ ...options,
    readManifest: async () => lanManifest('192.168.1.19:8081'),
    onLanReuse: (value: string) => { url = value; },
  }), true);

  assert.equal(url, 'exp://192.168.1.19:8081');
});

// TEST 8: Tunnel startup reuses an existing `.exp.direct` tunnel session and rejects a local LAN server.
test('tunnel startup reuses a tunnel without USB and rejects an existing LAN server', async () => {
  const options = { port: 8082, tunnel: true, useExpoGo: true, projectRoot: process.cwd(),
    sdkVersion: 'exposdk:54.0.0', probe: async () => true };
  let url = '';

  // When the manifest host is a tunnel domain (`example.exp.direct`), reuse succeeds and emits `exp://example.exp.direct`.
  assert.equal(await reuseMetroSession({ ...options,
    readManifest: async () => lanManifest('example.exp.direct'),
    onLanReuse: (value: string) => { url = value; },
  }), true);

  assert.equal(url, 'exp://example.exp.direct');

  // When the existing server is only advertising a LAN IP (`192.168.0.101:8081`), tunnel mode rejects it.
  await assert.rejects(reuseMetroSession({ ...options,
    readManifest: async () => lanManifest() }), /not using a tunnel/);
});

// TEST 9: USB startup with a healthy `adb reverse` tunnel opens Expo Go on the phone screen at `exp://127.0.0.1:8082`.
test('reuses Metro and opens Expo Go at the forwarded USB address', async () => {
  // Capture the ADB arguments passed to `open` (which launches the app UI on the connected Android phone).
  let opened: string[] | null = null;
  assert.equal(await reuseMetroSession({
    port: 8082, useExpoGo: true, reverseSucceeded: true,
    probe: async (port: number) => { assert.equal(port, 8082); return true; },
    open: (args: string[]) => { opened = args; return { status: 0 }; },
  }), true);

  // Verify the exact Android Activity Manager (`am start`) intent used to open Expo Go (`host.exp.exponent`) on the device.
  assert.deepEqual(opened, ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW',
    '-d', 'exp://127.0.0.1:8082', '-p', 'host.exp.exponent']);
});

// TEST 10: When no Metro server is running on the port (`probe` returns `false`), do not launch any app on the phone.
test('absent Metro never opens an old project URL', async () => {
  assert.equal(await reuseMetroSession({
    port: 8081, probe: async () => false,
    open: () => assert.fail('must not open an app without Metro'),
  }), false);
});

// TEST 11: If the port is occupied by a non-Metro process or `adb reverse` failed, reject without opening the phone app.
test('occupied/unresponsive ports and failed USB forwarding do not reuse an unsafe session', async () => {
  const open = () => assert.fail('must not open an unreachable project');

  // Non-Metro service occupying port 8081 causes `probe` to throw.
  await assert.rejects(reuseMetroSession({ port: 8081, open,
    probe: async () => { throw new Error('not Metro'); },
  }), /not Metro/);

  // Metro is running, but `reverseSucceeded` is `false` (phone cannot reach `127.0.0.1:8081`).
  await assert.rejects(reuseMetroSession({ port: 8081, open,
    probe: async () => true, reverseSucceeded: false,
  }), /USB forwarding failed/);
});

// TEST 12: Detect Android `am start` intent resolution errors written to `stdout` even when `adb` exits with code 0.
test('Android intent failures are reported even when am exits with status zero', async () => {
  await assert.rejects(reuseMetroSession({ port: 8081,
    probe: async () => true, reverseSucceeded: true,

    // `am start` prints `Error: Activity not started...` to stdout while still returning exit status 0.
    open: () => ({ status: 0, stdout: 'Error: Activity not started, unable to resolve Intent' }),
  }), /unable to resolve Intent/);
});

// TEST 13: When `useExpoGo` is `false`, `androidProjectIntent` targets the custom native client (`com.rtx5.app`) with an encoded manifest URL.
test('development clients receive the encoded manifest URL and correct package', () => {
  // Build the `adb shell am start` argument list for the custom development client on port 8081.
  const intent = androidProjectIntent(8081, false);

  // Argument at index 6 (after `-d`) is the deep-link URL that opens the RTX5 dev client UI on the phone.
  assert.equal(intent[6], 'rtx5://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081');

  // Last argument (after `-p`) is the Android application package ID.
  assert.equal(intent.at(-1), 'com.rtx5.app');
});

// TEST 14: USB localhost reuse validates projectRoot and runtime (Expo Go vs dev-client) when provided.
test('USB localhost reuse rejects another project or mismatched runtime before opening the phone app', async () => {
  const open = () => assert.fail('must not open an incompatible Metro session');

  // Reject a Metro server belonging to another project folder.
  await assert.rejects(reuseMetroSession({
    port: 8081, useExpoGo: true, reverseSucceeded: true,
    projectRoot: process.cwd(), sdkVersion: 'exposdk:54.0.0',
    probe: async () => true,
    readManifest: async () => ({
      runtimeVersion: 'exposdk:54.0.0',
      extra: { expoClient: { hostUri: '127.0.0.1:8081', _internal: { projectRoot: '/another-project' } } },
    }),
    open,
  }), /does not belong/);

  // Reject a native dev-client runtime when Expo Go (`--go`) is requested.
  await assert.rejects(reuseMetroSession({
    port: 8081, useExpoGo: true, reverseSucceeded: true,
    projectRoot: process.cwd(), sdkVersion: 'exposdk:54.0.0',
    probe: async () => true,
    readManifest: async () => ({ ...lanManifest('127.0.0.1:8081'), runtimeVersion: 'native-fingerprint' }),
    open,
  }), /native runtime/);

  // Reject an Expo Go (`exposdk:*`) server when `--dev-client` (`useExpoGo: false`) is requested.
  await assert.rejects(reuseMetroSession({
    port: 8081, useExpoGo: false, reverseSucceeded: true,
    projectRoot: process.cwd(),
    probe: async () => true,
    readManifest: async () => lanManifest('127.0.0.1:8081'),
    open,
  }), /dev-client runtime/);

  // Matching project root (including case-insensitive Windows drive letters) and matching runtime reuses cleanly.
  let openedArgs: string[] | null = null;
  assert.equal(await reuseMetroSession({
    port: 8081, useExpoGo: true, reverseSucceeded: true,
    projectRoot: process.cwd(), sdkVersion: 'exposdk:54.0.0',
    probe: async () => true,
    readManifest: async () => lanManifest('127.0.0.1:8081'),
    open: (args: string[]) => { openedArgs = args; return { status: 0 }; },
  }), true);
  assert.deepEqual(openedArgs, ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW',
    '-d', 'exp://127.0.0.1:8081', '-p', 'host.exp.exponent']);
  assert.equal(sameProjectRoot('C:\\Users\\Demo\\App', 'c:\\users\\demo\\app', 'win32'), true);
});

// TEST 15: Launcher control flags force a fresh Metro restart for `--restart`, `--clear`, and `-c`, while stripping launcher-only flags.
test('parseLauncherFlags handles --restart, --clear/-c, and rejects invalid --reuse-only combinations', () => {
  assert.deepEqual(parseLauncherFlags(['--go', '--localhost']), {
    reuseOnly: false,
    forceRestart: false,
    forwardedArgs: ['--go', '--localhost'],
  });
  assert.deepEqual(parseLauncherFlags(['--go', '--localhost', '--restart']), {
    reuseOnly: false,
    forceRestart: true,
    forwardedArgs: ['--go', '--localhost'],
  });
  assert.deepEqual(parseLauncherFlags(['--go', '--localhost', '--clear']), {
    reuseOnly: false,
    forceRestart: true,
    forwardedArgs: ['--go', '--localhost', '--clear'],
  });
  assert.deepEqual(parseLauncherFlags(['--go', '--localhost', '-c']), {
    reuseOnly: false,
    forceRestart: true,
    forwardedArgs: ['--go', '--localhost', '-c'],
  });
  assert.deepEqual(parseLauncherFlags(['--go', '--reuse-only']), {
    reuseOnly: true,
    forceRestart: false,
    forwardedArgs: ['--go'],
  });
  assert.throws(() => parseLauncherFlags(['--go', '--reuse-only', '--restart']), /Cannot combine/);
  assert.throws(() => parseLauncherFlags(['--go', '--reuse-only', '--clear']), /Cannot combine/);
});

// TEST 16: Windows netstat parser and stopProcessOnPort target only listening PIDs on the exact Metro port and wait for release.
test('parseListeningPidsFromNetstat and stopProcessOnPort stop only exact listening PIDs and wait for release', async () => {
  const sample = [
    '  TCP    127.0.0.1:8081         0.0.0.0:0              LISTENING       392',
    '  TCP    [::]:8081              [::]:0                 LISTENING       392',
    '  TCP    127.0.0.1:8081         127.0.0.1:49372        ESTABLISHED     392',
    '  TCP    127.0.0.1:80810        0.0.0.0:0              LISTENING       9999',
    '  TCP    127.0.0.1:8082         0.0.0.0:0              LISTENING       444',
  ].join('\r\n');
  assert.deepEqual(parseListeningPidsFromNetstat(sample, 8081), [392]);
  assert.deepEqual(parseListeningPidsFromNetstat(sample, 8082), [444]);

  const killed: number[] = [];
  let checks = 0;
  const stopped = await stopProcessOnPort(8081, {
    getPids: () => [392, process.pid],
    killPid: (pid: number) => { killed.push(pid); return true; },
    probe: async () => { checks += 1; return checks < 2; },
    waitMs: 1,
    maxWaitMs: 500,
  });
  assert.deepEqual(killed, [392]);
  assert.deepEqual(stopped, [392]);
  assert.equal(checks, 2);
});

