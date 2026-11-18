const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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

function ensureHostTcpBridge({ projectRoot, env = process.env, adbCommand, usbDeviceAvailable }) {
  try {
    if (isHostTcpBridgeRunning(env)) {
      console.log('[tcp:host-bridge] Host Binary TCP Bridge is active on 127.0.0.1:18404.');
      return true;
    }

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

      for (let i = 0; i < 12; i += 1) {
        if (isHostTcpBridgeRunning(env)) {
          console.log('[tcp:host-bridge] Started Host Binary TCP Bridge on 127.0.0.1:18404 (ready for iPhone/Android Expo Go).');
          return true;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
      }
    }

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
