/**
 * FILE: scripts/android/existingMetroSession.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Detects whether a Metro bundler server is already running on the chosen port
 *   and decides if it is safe to reuse instead of starting a second conflicting server.
 *   It verifies that the running server belongs to this exact project folder, uses
 *   the right runtime (Expo Go vs native dev client), and advertises a reachable
 *   network address (Wi-Fi IP, tunnel domain, or USB loopback).
 *
 * HOW TO RUN IT / WHEN IT RUNS:
 *   Not run directly — imported by `scripts/android/start-dev-client-usb.js` and
 *   `scripts/android/terminalQr.js`, and tested by `tests/startup/existingMetroSession.test.ts`.
 *
 * WORDS USED:
 *   - Metro: React Native's local JavaScript bundler and development server.
 *   - Manifest: JSON metadata served by Expo describing the project root, runtime version, and URL.
 *   - Loopback (`127.0.0.1` / `localhost`): local-only address pointing to the same machine.
 *   - Android Intent: a system message sent over ADB to launch an app with a deep-link URL.
 */

const http = require('node:http');
const path = require('node:path');
const { isIP } = require('node:net');

// Probes `http://127.0.0.1:<port>/status` to distinguish: running Metro (true), unused port (false), or another app (throws).
function isMetroRunning(port) {
  return new Promise((resolve, reject) => {
    const request = http.get(`http://127.0.0.1:${port}/status`, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.on('error', reject);
      response.on('end', () => {
        if (response.statusCode === 200 && body.trim() === 'packager-status:running') {
          resolve(true);
        } else {
          reject(new Error(`Port ${port} is occupied by a service that is not Metro.`));
        }
      });
    });

    // A bundle/fingerprint request can briefly occupy the existing Expo process.
    request.setTimeout(15000, () => request.destroy(new Error(`Metro on port ${port} did not respond.`)));
    request.on('error', (error) => {
      if (error.code === 'ECONNREFUSED') resolve(false);
      else reject(error);
    });
  });
}

// Builds the ADB command arguments that open either Expo Go or our custom dev client on a USB Android phone.
function androidProjectIntent(port, useExpoGo) {
  const manifestUrl = `http://127.0.0.1:${port}`;
  const url = useExpoGo
    ? `exp://127.0.0.1:${port}`
    : `rtx5://expo-development-client/?url=${encodeURIComponent(manifestUrl)}`;
  return ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', url,
    '-p', useExpoGo ? 'host.exp.exponent' : 'com.rtx5.app'];
}

// Fetches the running Expo manifest with timeout retries and resolves the true advertised LAN/tunnel host.
async function readMetroManifest(port, { fetchManifest = fetch, attempts = 3, timeoutMs = 15000, onRetry } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      // Request the Android Expo JSON manifest from local Metro.
      const response = await fetchManifest(`http://127.0.0.1:${port}/`, {
        headers: { 'expo-platform': 'android', accept: 'application/expo+json' },
        signal,
      });
      if (!response.ok) throw new Error(`Could not read the existing Expo manifest (${response.status}).`);
      const manifest = await response.json();
      const client = manifest.extra?.expoClient;

      if (client?.hostUri && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(`http://${client.hostUri}`).hostname)) {
        // Expo builds manifest URLs from the request's Host header. A local
        // health check therefore reports localhost even for a LAN server.
        // Its redirect endpoint exposes the server's configured address.
        const connection = await fetchManifest(`http://127.0.0.1:${port}/_expo/link?platform=android&choice=expo-go`, {
          redirect: 'manual', signal,
        });
        const location = connection.headers.get('location');
        if (connection.status === 307 && location) {
          const address = new URL(location);
          if (address.protocol === 'exp:' && address.host) {
            return { ...manifest, extra: { ...manifest.extra, expoClient: { ...client, hostUri: address.host } } };
          }
        }
      }
      return manifest;
    } catch (error) {
      // Only retry transient timeout errors; non-timeout HTTP/JSON errors fail immediately.
      if (error.name !== 'TimeoutError' && signal.reason?.name !== 'TimeoutError') throw error;
      if (attempt === attempts) {
        throw new Error(`Metro is running on port ${port}, but its Expo manifest did not respond after ${attempts} attempts. Stop that Metro terminal with Ctrl+C, then run npx expo start again.`, { cause: error });
      }
      onRetry?.(attempt);
    }
  }
}

// Checks for an existing Metro server, validates it matches the requested mode/project, and reuses it (QR or USB launch).
async function reuseMetroSession({ port, useExpoGo, reverseSucceeded, open, probe = isMetroRunning,
  lan = false, tunnel = false, projectRoot, sdkVersion, lanHost, lanAddresses, onLanReuse, readManifest = readMetroManifest }) {
  // Step 1: If nothing is listening on this port, tell the caller to start a fresh Metro server.
  if (!await probe(port)) return false;

  // Step 2: In Wi-Fi (LAN) or Tunnel mode, verify the manifest belongs to this repo, runtime, and network before showing a QR.
  if (lan || tunnel) {
    const manifest = await readManifest(port);
    const client = manifest.extra?.expoClient;
    if (!client?._internal?.projectRoot || path.resolve(client._internal.projectRoot) !== path.resolve(projectRoot)) {
      throw new Error(`Metro on port ${port} does not belong to this project. Stop it or choose another --port.`);
    }
    if (sdkVersion && manifest.runtimeVersion !== sdkVersion) {
      throw new Error('The existing server is using a native runtime. Stop it and run npm run start:lan for Expo Go.');
    }

    // Confirm the advertised host matches tunnel vs active Wi-Fi adapter rules so we never print a dead QR code.
    const hostUri = client.hostUri;
    if (!hostUri) throw new Error('The existing server has no Expo connection address. Stop it and restart.');
    const hostname = new URL(`http://${hostUri}`).hostname;
    if (tunnel && (isIP(hostname) || ['localhost', '[::1]'].includes(hostname))) {
      throw new Error('The existing server is not using a tunnel. Stop it with Ctrl+C or choose another --port.');
    }
    if (lan && (['127.0.0.1', 'localhost', '[::1]'].includes(hostname) || (lanHost && hostname !== lanHost))) {
      throw new Error(`The existing server advertises ${hostUri}, which is not the selected Wi-Fi address. Stop it with Ctrl+C and run npm run start:lan.`);
    }
    if (lan && isIP(hostname) && lanAddresses && !lanAddresses.includes(hostname)) {
      throw new Error(`The existing server advertises ${hostUri}, but that network address is no longer active. Stop it with Ctrl+C and restart on the phone's network, or use --tunnel.`);
    }

    const url = useExpoGo ? `exp://${hostUri}`
      : `rtx5://expo-development-client/?url=${encodeURIComponent(`http://${hostUri}`)}`;
    onLanReuse?.(url);
    return true;
  }

  // Step 3: In USB localhost mode, ensure ADB port forwarding succeeded, then launch the app on the phone via intent.
  if (!reverseSucceeded) {
    throw new Error('Metro is already running, but USB forwarding failed. Connect one Android phone and retry.');
  }
  const result = open(androidProjectIntent(port, useExpoGo));
  // Android `am start` sometimes prints `Error:` to stdout while still returning exit status 0, so inspect stdout too.
  if (result.error || result.status !== 0 || /Error:|Exception/.test(result.stdout || '')) {
    throw new Error(result.error?.message || result.stderr || result.stdout || 'Could not open the project on Android.');
  }
  return true;
}

module.exports = { isMetroRunning, androidProjectIntent, reuseMetroSession, readMetroManifest };
