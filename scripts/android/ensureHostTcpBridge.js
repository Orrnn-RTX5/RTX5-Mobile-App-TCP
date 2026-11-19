/**
 * FILE: scripts/android/ensureHostTcpBridge.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Ensures the Binary TCP Bridge is reachable on the developer's computer at
 *   `127.0.0.1:18404`.
 *   This lets phones using Expo Go over Wi-Fi or Tunnel (including iPhones,
 *   which cannot run Android `.so` libraries) proxy their binary broker TCP
 *   requests through Metro to the bridge running on the laptop.
 *   If no host bridge executable exists, it falls back to forwarding port 18404
 *   from an attached USB Android phone.
 *
 * HOW TO RUN IT / WHEN IT RUNS:
 *   Not run directly — called by `scripts/android/start-dev-client-usb.js`
 *   before starting Metro.
 *
 * WORDS USED:
 *   - Host machine: the developer's laptop/PC running Metro.
 *   - Loopback (`127.0.0.1`): local-only network address meaning "this computer".
 *   - Detached process: a background program that stays alive even after this script finishes.
 */

const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Pings `127.0.0.1:18404` on this computer to check if the host TCP bridge is already healthy.
function isHostTcpBridgeRunning(env) {
  try {
    const probe = spawnSync(
      process.platform === 'win32' ? 'curl.exe' : 'curl',
      ['-s', '-m', '1', 'http://127.0.0.1:18404/api/tcp-client/status'],
      { env, encoding: 'utf8', timeout: 3000 },
    );
    return probe.status === 0 && Boolean(probe.stdout && probe.stdout.includes('"connected"'));
  } catch {
    return false;
  }
}

// Starts the local host TCP bridge binary (or forwards from a USB Android phone as a fallback).
function ensureHostTcpBridge({ projectRoot, env = process.env, adbCommand, usbDeviceAvailable }) {
  try {
    // Step 1: Fast path — nothing to do if the bridge is already listening on port 18404.
    if (isHostTcpBridgeRunning(env)) {
      console.log('[tcp:host-bridge] Host Binary TCP Bridge is active on 127.0.0.1:18404.');
      return true;
    }

    // Step 2: If the prebuilt host bridge executable exists, launch it detached in the background.
    const hostBridgeExe = path.join(
      projectRoot,
      'native',
      'host-bridge',
      process.platform === 'win32' ? 'rtx5-host-bridge.exe' : 'rtx5-host-bridge',
    );

    if (fs.existsSync(hostBridgeExe)) {
      const dataDir = path.join(os.tmpdir(), 'rtx5-host-bridge-data');
      fs.mkdirSync(dataDir, { recursive: true });
      const child = spawn(hostBridgeExe, [], {
        cwd: path.dirname(hostBridgeExe),
        env: {
          ...env,
          RTX5_MOBILE_DATA_DIR: dataDir,
          RTX5_LOCAL_ADDR: '127.0.0.1:18404',
        },
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();

      // Poll up to 12 times (about 3 seconds total) until the newly spawned bridge starts accepting requests.
      for (let i = 0; i < 12; i += 1) {
        if (isHostTcpBridgeRunning(env)) {
          console.log('[tcp:host-bridge] Started Host Binary TCP Bridge on 127.0.0.1:18404 (ready for iPhone/Android Expo Go).');
          return true;
        }
        // Synchronously pause 250ms between health probes without blocking the OS CPU.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
      }
    }

    // Step 3: Fallback — if a USB Android phone is already running the device bridge, forward its port 18404 here.
    if (adbCommand && usbDeviceAvailable) {
      spawnSync(adbCommand, ['forward', 'tcp:18404', 'tcp:18404'], {
        cwd: projectRoot,
        env,
        stdio: 'ignore',
        timeout: 4000,
      });
      if (isHostTcpBridgeRunning(env)) {
        console.log('[tcp:host-bridge] Forwarded 127.0.0.1:18404 via USB device bridge.');
        return true;
      }
    }

    return false;
  } catch {
    return false;
  }
}

module.exports = { ensureHostTcpBridge, isHostTcpBridgeRunning };
