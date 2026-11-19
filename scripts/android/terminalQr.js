/**
 * FILE: scripts/android/terminalQr.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Renders a scannable Expo Go QR code and project URL in the terminal, and
 *   provides a watcher that polls Metro until its final LAN/tunnel address and
 *   runtime are ready before printing the QR code once.
 *   This is needed because Expo CLI hides its built-in QR code whenever terminal
 *   output is piped or redirected (for example inside IDE task panels).
 *
 * HOW TO RUN IT / WHEN IT RUNS:
 *   Not run directly — imported by `scripts/android/start-dev-client-usb.js` and
 *   tested by `tests/startup/terminalQr.test.ts`.
 */

const path = require('node:path');
const { isIP } = require('node:net');

// Prints a heading, Unicode QR code matrix (using Expo's QR utility or `qrcode-terminal`), and plain URL to stdout.
function printProjectQr(url) {
  const expoRoot = path.dirname(require.resolve('expo/package.json'));
  const cliRoot = path.dirname(require.resolve('@expo/cli/package.json', { paths: [expoRoot] }));
  const expoPkg = require('expo/package.json');
  const sdkMajor = String(expoPkg.version || '58').split('.')[0];
  console.log('\nRTX5 - Scan this QR in Expo Go\n');

  // Prefer Expo CLI's own compact QR printer, falling back to `qrcode-terminal` if Expo changes internal paths.
  try {
    const expoQr = require(path.join(cliRoot, 'build', 'src', 'utils', 'qr.js'));
    expoQr.printQRCode(url).print();
  } catch {
    try {
      const qr = require(require.resolve('qrcode-terminal', { paths: [cliRoot] }));
      qr.generate(url, { small: true });
    } catch {}
  }
  console.log(`\nProject URL: ${url}`);
  console.log(`Android: use Expo Go for SDK ${sdkMajor}. Keep this terminal open.`);
}

// Polls Metro's manifest until it matches this project, runtime, and final host type, optionally pre-warms, then prints the QR once.
// Expo omits its QR when stdout is redirected (including task terminals).
// Wait for the manifest's final connection address, then print a QR ourselves.
function watchStartupQr({ port, hostType, useExpoGo, projectRoot, sdkVersion,
  readManifest, prepare, print = printProjectQr, intervalMs = 1000 }) {
  let stopped = false;
  let reading = false;

  // Returns a cleanup callback so the caller can stop polling when Expo exits or succeeds.
  const stop = () => { stopped = true; clearInterval(timer); };

  const timer = setInterval(async () => {
    // Prevent overlapping polls if a manifest fetch or bundle pre-warm takes longer than `intervalMs`.
    if (reading || stopped) return;
    reading = true;
    try {
      const manifest = await readManifest(port);
      if (stopped) return;

      // Ignore manifests from another project or a mismatched runtime (e.g. native fingerprint when waiting for Expo Go).
      const client = manifest.extra?.expoClient;
      if (!client?.hostUri || !client._internal?.projectRoot) return;
      if (path.resolve(client._internal.projectRoot) !== path.resolve(projectRoot)) return;
      if (useExpoGo && manifest.runtimeVersion !== sdkVersion) return;

      // Ignore temporary loopback or raw-IP addresses until the requested LAN or tunnel domain is ready.
      const hostname = new URL(`http://${client.hostUri}`).hostname;
      const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(hostname);
      if (hostType === 'tunnel' && (isIP(hostname) || loopback)) return;
      if (hostType === 'lan' && loopback) return;

      // Build the deep-link URL, run optional pre-warming, stop polling, and print the QR exactly once.
      const url = useExpoGo ? `exp://${client.hostUri}`
        : `rtx5://expo-development-client/?url=${encodeURIComponent(`http://${client.hostUri}`)}`;
      if (prepare) await prepare(manifest);
      if (stopped) return;
      stop();
      print(url);
    } catch {
      // Startup and tunnel connection can take a moment; retry while Metro lives.
    } finally {
      reading = false;
    }
  }, intervalMs);
  return stop;
}

module.exports = { printProjectQr, watchStartupQr };
