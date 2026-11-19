/**
 * FILE: scripts/android/ensureDeviceTcpBridge.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Starts the native binary TCP bridge (`librtx5tcp.so`) directly on a
 *   USB-connected Android phone when developing inside Expo Go.
 *   Because Expo Go does not include our custom native C/Rust library, this
 *   helper compiles a tiny Java launcher (`bridge.jar`), pushes both files into
 *   `/data/local/tmp` on the phone via ADB, and starts the bridge listening on
 *   `127.0.0.1:18404` on the phone so the app can talk to the broker TCP server.
 *
 * HOW TO RUN IT / WHEN IT RUNS:
 *   Not run directly — called automatically by `scripts/android/start-dev-client-usb.js`
 *   when a USB Android phone is attached.
 *
 * WORDS USED:
 *   - ABI (Application Binary Interface): the phone's CPU architecture (e.g. `arm64-v8a` or `x86_64`).
 *   - `.so` file: a compiled native shared library for Android.
 *   - `d8`: Android SDK tool that converts Java `.class` bytecode into Android DEX format inside a `.jar`.
 *   - `app_process`: Android's built-in command for running a standalone Java `main` class on the phone.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Checks if the TCP bridge is already responding on port 18404 inside the connected Android phone.
function isDeviceTcpBridgeRunning(adbCommand, env) {
  const probe = spawnSync(
    adbCommand,
    ['shell', 'curl -s -m 1 http://127.0.0.1:18404/api/tcp-client/status'],
    { env, encoding: 'utf8', timeout: 4000 },
  );
  return probe.status === 0 && Boolean(probe.stdout && probe.stdout.includes('"connected"'));
}

// Ensures the native TCP bridge is running on the USB phone; returns true if healthy, false if unavailable.
function ensureDeviceTcpBridge({ adbCommand, projectRoot, state, env }) {
  try {
    // Step 1: Fast path — skip setup if the bridge is already running on the phone.
    if (isDeviceTcpBridgeRunning(adbCommand, env)) {
      console.log('[tcp:bridge] Native Binary TCP Bridge (librtx5tcp.so) is active on phone (127.0.0.1:18404).');
      return true;
    }

    // Step 2: Ask the phone for its CPU architecture (ABI) and pick the matching `.so` binary.
    const abiProbe = spawnSync(
      adbCommand,
      ['shell', 'getprop ro.product.cpu.abi'],
      { env, encoding: 'utf8', timeout: 4000 },
    );
    const abi = (abiProbe.stdout || '').trim() || 'arm64-v8a';
    const soPath = path.join(
      projectRoot,
      'native',
      'jniLibs',
      abi.includes('x86_64') ? 'x86_64' : 'arm64-v8a',
      'librtx5tcp.so',
    );
    if (!fs.existsSync(soPath)) {
      return false;
    }

    // Step 3: Build a tiny cached Android DEX jar (`bridge.jar`) that loads `librtx5tcp.so` and starts it.
    const tmpDir = path.join(os.tmpdir(), 'rtx5bridge');
    fs.mkdirSync(tmpDir, { recursive: true });
    const jarPath = path.join(tmpDir, 'bridge.jar');

    if (!fs.existsSync(jarPath) && state?.java?.path && state?.tools?.requiredBuildTools) {
      const javacPath = path.join(
        state.java.path,
        'bin',
        process.platform === 'win32' ? 'javac.exe' : 'javac',
      );
      const d8Path = path.join(
        state.tools.requiredBuildTools,
        process.platform === 'win32' ? 'd8.bat' : 'd8',
      );
      if (fs.existsSync(javacPath) && fs.existsSync(d8Path)) {
        // Generate a minimal Java entry point whose JNI method signature matches `com.rtx5.app.MainApplication`.
        const javaFile = path.join(tmpDir, 'MainApplication.java');
        fs.writeFileSync(
          javaFile,
          [
            'package com.rtx5.app;',
            'public class MainApplication {',
            '  public static native void nativeStartRtx5Bridge(String dataDir);',
            '  public static void main(String[] args) throws Exception {',
            '    System.load("/data/local/tmp/librtx5tcp.so");',
            '    try { nativeStartRtx5Bridge("/data/local/tmp"); } catch (Throwable t) {}',
            '    Thread.sleep(Long.MAX_VALUE);',
            '  }',
            '}',
          ].join('\n'),
          'utf8',
        );

        // Compile the Java source to Java 8 bytecode, then convert it to an Android-compatible DEX jar using `d8`.
        spawnSync(javacPath, ['--release', '8', '-d', tmpDir, javaFile], {
          env: { ...env, JAVA_HOME: state.java.path },
          stdio: 'ignore',
          timeout: 15000,
        });
        spawnSync(
          d8Path,
          ['--output', jarPath, path.join(tmpDir, 'com', 'rtx5', 'app', 'MainApplication.class')],
          {
            env: { ...env, JAVA_HOME: state.java.path },
            shell: process.platform === 'win32',
            stdio: 'ignore',
            timeout: 15000,
          },
        );
      }
    }

    if (!fs.existsSync(jarPath)) {
      return false;
    }

    // Step 4: Copy the native library and DEX jar onto the phone and start the bridge in the background.
    spawnSync(adbCommand, ['push', soPath, '/data/local/tmp/librtx5tcp.so'], {
      env,
      stdio: 'ignore',
      timeout: 15000,
    });
    spawnSync(adbCommand, ['push', jarPath, '/data/local/tmp/bridge.jar'], {
      env,
      stdio: 'ignore',
      timeout: 10000,
    });
    spawnSync(
      adbCommand,
      [
        'shell',
        'chmod 755 /data/local/tmp/librtx5tcp.so; RTX5_MOBILE_DATA_DIR=/data/local/tmp nohup app_process -Djava.class.path=/data/local/tmp/bridge.jar /data/local/tmp com.rtx5.app.MainApplication >/data/local/tmp/bridge.log 2>&1 </dev/null & sleep 1',
      ],
      { env, stdio: 'ignore', timeout: 10000 },
    );

    // Step 5: Confirm the bridge status endpoint is now responding on port 18404.
    const active = isDeviceTcpBridgeRunning(adbCommand, env);
    if (active) {
      console.log('[tcp:bridge] Started Native Binary TCP Bridge (librtx5tcp.so) on phone (127.0.0.1:18404).');
    }
    return active;
  } catch {
    return false;
  }
}

module.exports = { ensureDeviceTcpBridge, isDeviceTcpBridgeRunning };
