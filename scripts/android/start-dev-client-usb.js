/**
 * FILE: scripts/android/start-dev-client-usb.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Main development launcher for the RTX5 mobile app! Nearly every `npm start`
 *   variant delegates here. It coordinates everything needed to run the app smoothly
 *   in Expo Go or a custom native dev client over USB, Wi-Fi (LAN), or Tunnel:
 *     1. Parses CLI flags and picks the best connection mode (USB localhost, Wi-Fi LAN, or Tunnel).
 *     2. Sets up ADB reverse port forwarding and starts the native TCP bridges (device + host).
 *     3. Safely reuses an already-running Metro server if valid (or restarts a stale one on Windows).
 *     4. Spawns Expo / Metro, pre-warms the JS bundle so phones do not time out on first scan,
 *        prints a scannable terminal QR code, and auto-recovers USB forwarding if the cable blips.
 *
 * HOW TO RUN IT:
 *   npm start                    (--go --tunnel)
 *   npm run start:lan            (--go --lan)
 *   npm run start:android:usb    (--go --localhost)
 *   npm run open:android         (--go --reuse-only)
 *   npm run start:dev-client:usb (--dev-client --localhost)
 *
 * KEY CLI FLAGS:
 *   --go / --dev-client : choose Expo Go runtime vs custom native build.
 *   --localhost / --lan / --tunnel : force USB, Wi-Fi, or public tunnel mode.
 *   --port <num>        : override Metro port (default 8081).
 *   --reuse-only        : reuse a running Metro server only; never launch a new one.
 *   --restart / --clear : stop any existing Metro server on this port and start a fresh one.
 *   --offline           : disable online Expo metadata checks (not valid with --tunnel).
 *
 * WORDS USED:
 *   - ADB reverse: forwards a TCP port on the phone back to the same port on the laptop over USB.
 *   - Pre-warming: downloading the JS bundle locally once so Metro caches it before the phone connects.
 *   - TTY: interactive terminal (versus piped/redirected output in an IDE task runner).
 */

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { createExpoStartOptions, selectConnectionOptions } = require('../expoStartOptions');
const { networkInterfaces } = require('node:os');
const {
  reuseMetroSession,
  readMetroManifest,
  parseLauncherFlags,
  getListeningPids,
  stopProcessOnPort,
} = require('./existingMetroSession');
const { printProjectQr, watchStartupQr } = require('./terminalQr');
const { ensureDeviceTcpBridge } = require('./ensureDeviceTcpBridge');
const { ensureHostTcpBridge } = require('./ensureHostTcpBridge');
const {
  buildAndroidEnv,
  formatDoctorReport,
  inspectAndroidEnv,
} = require('./androidEnv');

// Step 1: Inspect the Android toolchain, detect Expo's major SDK version, and parse startup flags.
const projectRoot = path.resolve(__dirname, '..', '..');
const state = inspectAndroidEnv(projectRoot);
const sdkVersion = `${require('expo/package.json').version.split('.')[0]}.0.0`;
const { reuseOnly, forceRestart, forwardedArgs } = parseLauncherFlags(process.argv.slice(2));
const startOptions = createExpoStartOptions(forwardedArgs, process.env, sdkVersion);

// Native dev-client builds require a healthy Android SDK/Java setup; Expo Go does not.
if (!startOptions.useExpoGo && state.issues.length) {
  console.error(formatDoctorReport(state));
  console.error('\nAndroid environment is not ready for USB dev-client startup.');
  process.exit(1);
}

// Step 2: Check whether ADB and a USB-connected Android phone are available, then pick USB vs LAN vs Tunnel.
let env = buildAndroidEnv(startOptions.env, state);
const adbCommand = state.tools.adb && fs.existsSync(state.tools.adb) ? state.tools.adb : 'adb';
const adbAvailable = spawnSync(adbCommand, ['version'], { env, stdio: 'ignore', timeout: 3000 }).status === 0;
const adbDevices = adbAvailable
  ? spawnSync(adbCommand, ['devices'], { env, encoding: 'utf8', timeout: 10000 })
  : null;
const usbDeviceAvailable = adbDevices?.status === 0 && /\tdevice(?:\r?\n|$)/.test(adbDevices.stdout || '');
const connection = selectConnectionOptions(startOptions, usbDeviceAvailable, networkInterfaces());
env = buildAndroidEnv(connection.env, state);
const reversePort = `tcp:${startOptions.port}`;

let reverseSucceeded = false;

// Runs `adb reverse tcp:<port> tcp:<port>` so the phone's `127.0.0.1:<port>` reaches Metro on this laptop.
function ensureAdbReverse({ stdio = 'ignore', timeout = 3000 } = {}) {
  if (!adbAvailable) {
    return false;
  }

  const reverseResult = spawnSync(
    adbCommand,
    ['reverse', reversePort, reversePort],
    {
      cwd: projectRoot,
      env,
      stdio,
      timeout,
    },
  );

  return reverseResult.status === 0;
}

// Step 3: Set up USB port forwarding and start the on-phone native TCP bridge when a USB phone is in use.
let deviceBridgeActive = false;
if (adbAvailable && (usbDeviceAvailable || connection.hostType === 'localhost' || reuseOnly)) {
  // USB can need a moment to reconnect. Do not switch to an unreachable LAN
  // address just because the first forwarding command timed out.
  reverseSucceeded = ensureAdbReverse({ stdio: 'inherit', timeout: 10000 });
  if (usbDeviceAvailable) deviceBridgeActive = ensureDeviceTcpBridge({ adbCommand, projectRoot, state, env });
  if (!reverseSucceeded) {
    reverseSucceeded = ensureAdbReverse({ stdio: 'inherit', timeout: 10000 });
    if (usbDeviceAvailable && !deviceBridgeActive) {
      deviceBridgeActive = ensureDeviceTcpBridge({ adbCommand, projectRoot, state, env });
    }
  }

  if (!reverseSucceeded) {
    console.warn(usbDeviceAvailable
      ? `\n[android:usb] Waiting for USB forwarding ${reversePort}; Expo will retry when opening the phone.`
      : `\n[android:usb] Waiting for a phone and USB forwarding ${reversePort}. Use --lan for Wi-Fi.`);
  }
}

// Step 4: Ensure the laptop-side TCP bridge is up so iPhones and Wi-Fi/Tunnel/USB Expo Go phones can proxy broker TCP traffic.
const hostBridgeActive = ensureHostTcpBridge({ projectRoot, env, adbCommand, usbDeviceAvailable });

// If the on-phone bridge failed to start (e.g. Android 14 SELinux / missing d8) while the
// laptop host bridge is healthy, reverse ports 18404 & 18414 over USB so direct loopback
// requests from Expo Go reach the host bridge without "Unable to load market quotes".
if (adbAvailable && usbDeviceAvailable && !deviceBridgeActive && hostBridgeActive) {
  spawnSync(adbCommand, ['reverse', 'tcp:18404', 'tcp:18404'], { cwd: projectRoot, env, stdio: 'ignore', timeout: 4000 });
  spawnSync(adbCommand, ['reverse', 'tcp:18414', 'tcp:18414'], { cwd: projectRoot, env, stdio: 'ignore', timeout: 4000 });
}

// Step 5: Assemble the final argument list to pass to Expo's CLI.
const hostArg = connection.hostArg;

const expoArgs = [...startOptions.args];

if (hostArg) {
  expoArgs.push(hostArg);
}

// Starting Metro alone leaves the phone on a previously failed LAN/tunnel URL.
// Open the project when USB forwarding is ready, using Expo's selected runtime.
if (connection.hostType === 'localhost' && (reverseSucceeded || usbDeviceAvailable) && !expoArgs.includes('--android')) {
  expoArgs.push('--android');
}

// Main async flow: reuse a healthy Metro session if possible, otherwise start Expo and monitor QR/USB health.
async function launch() {
  // Step 6: Try reusing an already-running Metro server if it matches this project, runtime, and network mode
  // (unless `--restart`, `--clear`, or `-c` was passed to force a fresh Metro session).
  let reused = false;
  if (forceRestart) {
    const existingPids = getListeningPids(startOptions.port);
    if (existingPids.length > 0) {
      console.log(`[expo:start] Stopping existing Metro server on port ${startOptions.port} (PID ${existingPids.join(', ')}) to start a fresh session...`);
      await stopProcessOnPort(startOptions.port, { getPids: () => existingPids });
    }
  } else {
    try {
      reused = await reuseMetroSession({
        port: startOptions.port,
        useExpoGo: startOptions.useExpoGo,
        reverseSucceeded,
        lan: !reuseOnly && connection.hostType === 'lan',
        tunnel: !reuseOnly && connection.hostType === 'tunnel',
        projectRoot,
        sdkVersion: startOptions.useExpoGo ? `exposdk:${sdkVersion}` : undefined,
        readManifest: (port) => readMetroManifest(port, {
          onRetry: () => console.log('[expo:start] Metro is still preparing its manifest; retrying...'),
        }),
        lanHost: env.REACT_NATIVE_PACKAGER_HOSTNAME,
        lanAddresses: Object.values(networkInterfaces()).flat()
          .filter((address) => address && !address.internal)
          .map((address) => address.address),
        onLanReuse: (url) => {
          printProjectQr(url);
        },
        open: (args) => spawnSync(adbCommand, args, {
          cwd: projectRoot, env, encoding: 'utf8', timeout: 10000,
        }),
      });
    } catch (reuseErr) {
      if (reuseOnly) throw reuseErr;
      // If an incompatible or stale Metro server occupies this port, stop it and wait for the port to close before starting fresh.
      console.log(`[expo:start] Restarting Metro on port ${startOptions.port} (${reuseErr.message})`);
      await stopProcessOnPort(startOptions.port);
      reused = false;
    }
  }
  if (reused) {
    const ownerPids = getListeningPids(startOptions.port);
    const pidLabel = ownerPids.length > 0 ? ` (PID ${ownerPids.join(', ')})` : '';
    console.log(`[android:${connection.hostType}] Reused the existing Metro server on port ${startOptions.port}${pidLabel}. No new server started.`);
    if (!reuseOnly) {
      console.log(`[android:${connection.hostType}] Metro is already running in another terminal. Stop it with Ctrl+C there, or run with -- --restart (or -- --clear) to start a fresh server here.`);
    }
    return;
  }
  if (reuseOnly) {
    throw new Error(`No Metro server is running on port ${startOptions.port}. No new server started.`);
  }

  // Step 7: Re-verify runtime patches for dev middleware and tunnel stability right before launching Metro.
  // Ensure @expo/ws-tunnel and @expo/cli runtime patches are applied before spawning Expo CLI.
  try {
    require('../patch-react-native-dev-middleware');
  } catch {
    // Continue if postinstall patches cannot be refreshed.
  }

  // Step 8: Spawn Expo CLI directly through Node (piping stdout in non-TTY terminals so we can render our own QR).
  // Launch Node directly: spawning npx.cmd is unreliable on Windows and paths with spaces.
  const expoCliPath = path.join(path.dirname(require.resolve('expo/package.json')), 'bin', 'cli');
  const child = spawn(process.execPath, [expoCliPath, ...expoArgs], {
    cwd: projectRoot,
    env,
    stdio: process.stdout.isTTY ? 'inherit' : ['inherit', 'pipe', 'pipe'],
  });

  // Safely drains a fetch response stream without tripping Node 24 undici double-close races (ERR_INVALID_STATE).
  const drainResponseBody = async (response) => {
    const body = response?.body;
    if (!body) return;
    try {
      for await (const _chunk of body) { /* drain without retaining the bundle */ }
    } catch (err) {
      try {
        if (typeof body.cancel === 'function' && !body.locked) {
          await body.cancel().catch(() => {});
        }
      } catch {
        // Ignore stream cancellation races on Node 24 undici.
      }
      if (err?.code !== 'ERR_INVALID_STATE') {
        throw err;
      }
    }
  };

  // Pre-fetches the JS bundles locally from Metro so the first phone scan loads fast instead of timing out over tunnel.
  const prepareBundles = async (manifest, quiet = false) => {
    if (!manifest.launchAsset?.url) return;
    const baseBundleUrl = new URL(manifest.launchAsset.url, `http://127.0.0.1:${startOptions.port}`);
    baseBundleUrl.protocol = 'http:';
    baseBundleUrl.host = `127.0.0.1:${startOptions.port}`;

    const warmPlatform = async (platform) => {
      const targetUrl = new URL(baseBundleUrl.toString());
      targetUrl.searchParams.set('platform', platform);
      const response = await fetch(targetUrl, { signal: AbortSignal.timeout(180000) });
      if (!response.ok) {
        try {
          if (typeof response.body?.cancel === 'function' && !response.body.locked) {
            await response.body.cancel().catch(() => {});
          }
        } catch {
          // Ignore stream cancellation races on error responses.
        }
        throw new Error(`${platform} bundle failed (${response.status}).`);
      }
      await drainResponseBody(response);

      // If lazy bundling is enabled, also warm Expo Router's main entry chunk so navigation loads right away.
      if (targetUrl.searchParams.get('lazy') === 'true') {
        const qualifiedUrl = new URL(targetUrl.toString());
        qualifiedUrl.pathname = '/node_modules/expo-router/build/qualified-entry.bundle';
        qualifiedUrl.searchParams.set('modulesOnly', 'true');
        qualifiedUrl.searchParams.set('runModule', 'false');
        const qualifiedRes = await fetch(qualifiedUrl, { signal: AbortSignal.timeout(180000) }).catch(() => null);
        if (qualifiedRes?.ok) {
          await drainResponseBody(qualifiedRes).catch(() => {});
        } else {
          try {
            if (typeof qualifiedRes?.body?.cancel === 'function' && !qualifiedRes.body.locked) {
              await qualifiedRes.body.cancel().catch(() => {});
            }
          } catch {
            // Ignore stream cancellation races on lazy chunk warmup.
          }
        }
      }
    };

    const warmBothPlatforms = connection.hostType === 'tunnel' || connection.hostType === 'lan';
    // When running in tunnel/LAN without a USB Android device attached, warm iOS first so
    // an iPhone scanning the QR does not stall behind a cold Android compile; shared modules
    // stay cached in Metro so the second platform finishes in a few seconds right afterward.
    const platforms = warmBothPlatforms
      ? (usbDeviceAvailable ? ['android', 'ios'] : ['ios', 'android'])
      : ['android'];

    if (!quiet) {
      console.log(`\nPreparing the ${platforms.join(' & ')} bundle cache before showing the QR...`);
    } else if (warmBothPlatforms) {
      console.log(`\n[expo:start] Warming Metro bundle cache (${platforms.join(' -> ')})...`);
    }

    await warmPlatform(platforms[0]);
    for (let index = 1; index < platforms.length; index += 1) {
      await warmPlatform(platforms[index]).catch(() => null);
    }

    if (quiet && warmBothPlatforms) {
      console.log('[expo:start] Metro bundles are cached and ready for iOS & Android.');
    }
  };

  // Step 9: Watch for Metro readiness, pre-warm bundles, and print a QR when stdout is redirected (non-TTY).
  const shouldPrewarmBundleOnHost = !expoArgs.includes('--android');
  let stopQrWatcher = () => {};
  if (!process.stdout.isTTY) {
    child.stdout.pipe(process.stdout, { end: false });
    child.stderr.pipe(process.stderr, { end: false });
    let startupOutput = '';
    let watchingQr = false;
    child.stdout.on('data', (chunk) => {
      startupOutput = (startupOutput + chunk.toString()).slice(-2000);
      if (watchingQr || !startupOutput.includes('Logs for your project will appear below.')) return;
      watchingQr = true;
      stopQrWatcher = watchStartupQr({
        port: startOptions.port,
        hostType: connection.hostType,
        useExpoGo: startOptions.useExpoGo,
        projectRoot,
        sdkVersion: `exposdk:${sdkVersion}`,
        readManifest: readMetroManifest,
        prepare: shouldPrewarmBundleOnHost ? (manifest) => prepareBundles(manifest, false) : undefined,
      });
    });
  } else {
    // In interactive terminals Expo prints its own QR, so we still pre-warm without printing a duplicate QR.
    stopQrWatcher = watchStartupQr({
      port: startOptions.port,
      hostType: connection.hostType,
      useExpoGo: startOptions.useExpoGo,
      projectRoot,
      sdkVersion: `exposdk:${sdkVersion}`,
      readManifest: readMetroManifest,
      prepare: shouldPrewarmBundleOnHost ? (manifest) => prepareBundles(manifest, true) : undefined,
      print: () => {},
    });
  }

  // Step 10: In USB mode, periodically verify ADB reverse forwarding and reopen the phone app if the cable reconnects.
  let reverseWasHealthy = reverseSucceeded;
  let pendingUsbOpen = adbAvailable && connection.hostType === 'localhost' && !expoArgs.includes('--android');
  let openingUsbApp = false;

  // Launches the app on the USB phone once ADB forwarding recovers after an initial disconnect.
  const openRecoveredUsbSession = async () => {
    if (!pendingUsbOpen || openingUsbApp) return;
    openingUsbApp = true;
    try {
      const opened = await reuseMetroSession({
        port: startOptions.port,
        useExpoGo: startOptions.useExpoGo,
        reverseSucceeded: true,
        open: (args) => spawnSync(adbCommand, args, { cwd: projectRoot, env, encoding: 'utf8', timeout: 10000 }),
      });
      if (opened) {
        pendingUsbOpen = false;
        console.log(`[android:usb] Opened the project after USB forwarding recovered on port ${startOptions.port}.`);
      }
    } catch (error) {
      console.warn(`[android:usb] Waiting to open the USB project: ${error.message}`);
    } finally {
      openingUsbApp = false;
    }
  };

  // Every 5 seconds in USB localhost mode, check and re-apply `adb reverse` so brief USB drops self-heal.
  const reverseKeepAlive = adbAvailable && connection.hostType === 'localhost'
    ? setInterval(() => {
      if (ensureAdbReverse()) {
        if (!reverseWasHealthy) {
          console.log(`[android:usb] ADB reverse ${reversePort} restored.`);
        }
        reverseWasHealthy = true;
        void openRecoveredUsbSession();
        return;
      }

      if (reverseWasHealthy) {
        console.warn(`[android:usb] Waiting for ADB reverse ${reversePort} to be restored...`);
      }
      reverseWasHealthy = false;
    }, 5000)
    : null;

  // Step 11: Clean up background watchers and mirror the Expo child process exit code when it stops.
  child.on('exit', (code, signal) => {
    stopQrWatcher();
    if (reverseKeepAlive) {
      clearInterval(reverseKeepAlive);
    }

    if (signal) {
      process.kill(process.pid, signal);
      return;
    }

    process.exit(code ?? 1);
  });

  child.on('error', (error) => {
    stopQrWatcher();
    if (reverseKeepAlive) {
      clearInterval(reverseKeepAlive);
    }

    console.error(`Failed to start Expo session: ${error.message}`);
    process.exit(1);
  });
}

// Start the launcher and display any fatal startup error cleanly.
launch().catch((error) => {
  console.error(`[expo:start] ${error.message}`);
  process.exitCode = 1;
});
