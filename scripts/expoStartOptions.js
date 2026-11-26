/**
 * FILE: scripts/expoStartOptions.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Pure configuration helper that parses CLI flags and environment variables
 *   for starting Expo / Metro, validates conflicting options, and chooses the
 *   right network connection mode (`localhost` over USB, `lan` over Wi-Fi, or
 *   `tunnel`).
 *   When using Wi-Fi (`lan`) on laptops that also have VPN or wired Ethernet
 *   adapters, it inspects the computer's network interfaces to advertise the
 *   active Wi-Fi IPv4 address so phones can actually reach Metro.
 *
 * HOW TO RUN IT / WHEN IT RUNS:
 *   Not run directly — imported by `scripts/android/start-dev-client-usb.js`
 *   and tested by `tests/startup/expoUsbStart.test.ts`.
 *
 * KEY ENVIRONMENT VARIABLES READ / SET:
 *   - `RCT_METRO_PORT`: fallback Metro port if `--port` is not passed (defaults to 8081).
 *   - `RTX5_FORCE_RUNTIME_VERSION`: set to `exposdk:<sdkVersion>` for Expo Go startups.
 *   - `EXPO_OFFLINE`: defaults to `'1'` for local Expo Go startup and `'0'` for `--tunnel`.
 *   - `REACT_NATIVE_PACKAGER_HOSTNAME`: auto-populated with the unique Wi-Fi IP in LAN mode.
 */

const SINGLE_DASH_LONG_FLAGS = new Set([
  '-tunnel',
  '-lan',
  '-localhost',
  '-clear',
  '-offline',
  '-restart',
  '-reuse-only',
  '-host',
  '-port',
  '-go',
  '-dev-client',
  '-android',
  '-ios',
  '-web',
  '-help',
  '-https',
  '-minify',
  '-no-dev',
  '-scheme',
  '-max-workers',
  '-private-key-path',
  '-reset-cache',
]);

const CLI_VALUE_OPTIONS = new Set([
  '--port',
  '-p',
  '--host',
  '-m',
  '--max-workers',
  '--scheme',
  '--private-key-path',
]);

// Normalizes PowerShell-style single-dash long flags (e.g. `-tunnel` -> `--tunnel`, `-port=8082` -> `--port=8082`).
function normalizeSingleDashLongFlag(arg) {
  if (typeof arg !== 'string' || !arg.startsWith('-') || arg.startsWith('--')) return arg;
  if (SINGLE_DASH_LONG_FLAGS.has(arg)) return `-${arg}`;
  const eqIndex = arg.indexOf('=');
  if (eqIndex > 1 && SINGLE_DASH_LONG_FLAGS.has(arg.slice(0, eqIndex))) {
    return `-${arg}`;
  }
  return arg;
}

function normalizeStartArgs(rawArgs) {
  if (!Array.isArray(rawArgs)) return [];
  const normalized = [];
  let expectValue = false;
  for (let index = 0; index < rawArgs.length; index += 1) {
    const raw = rawArgs[index];
    if (raw === '--') {
      normalized.push(...rawArgs.slice(index));
      break;
    }
    if (expectValue) {
      normalized.push(raw);
      expectValue = false;
      continue;
    }
    const next = normalizeSingleDashLongFlag(raw);
    normalized.push(next);
    if (CLI_VALUE_OPTIONS.has(next)) {
      expectValue = true;
    }
  }
  return normalized;
}

// Parses and validates startup CLI flags (`--go`, `--dev-client`, `--port`, `--offline`, host modes) and prepares env vars.
function createExpoStartOptions(extraArgs, baseEnv, sdkVersion) {
  const normalizedExtraArgs = normalizeStartArgs(extraArgs);
  // Step 1: Reject mutually exclusive `--go` and `--dev-client` flags.
  const useExpoGo = normalizedExtraArgs.includes('--go');
  if (useExpoGo && normalizedExtraArgs.includes('--dev-client')) {
    throw new Error('Choose either --go or --dev-client.');
  }

  // Step 2: Strip launcher-managed flags and extract tunnel mode and Metro port number.
  const args = normalizedExtraArgs.filter((arg) => arg !== '--go' && arg !== '--dev-client' && arg !== '--offline');
  const hostIndex = args.indexOf('--host');
  const useTunnel = args.includes('--tunnel') || args.some((arg) => arg.startsWith('--tunnel='))
    || args.includes('--host=tunnel')
    || (hostIndex >= 0 && args[hostIndex + 1] === 'tunnel');
  const portIndex = args.indexOf('--port');
  const inlinePort = args.find((arg) => arg.startsWith('--port='));
  const port = Number(portIndex >= 0 ? args[portIndex + 1] : inlinePort ? inlinePort.slice(7) : baseEnv.RCT_METRO_PORT || 8081);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('The Metro port must be an integer from 1 to 65535.');
  }
  if (useTunnel && normalizedExtraArgs.includes('--offline')) {
    throw new Error('Tunnel mode needs an online connection; remove --offline.');
  }

  // Step 3: Clone the caller's environment (never mutating `baseEnv`) and apply Expo Go runtime/offline defaults.
  const env = { ...baseEnv };
  if (normalizedExtraArgs.includes('--offline')) env.EXPO_OFFLINE = '1';
  if (useExpoGo) {
    // Expo Go uses its SDK runtime, not the custom native build fingerprint.
    // Scope this override to the development server, never EAS builds/updates.
    env.RTX5_FORCE_RUNTIME_VERSION ||= `exposdk:${sdkVersion}`;
    // Local startup can use cached Expo metadata when the Expo API is slow.
    // A tunnel still requires Expo's online services.
    env.EXPO_OFFLINE ??= useTunnel ? '0' : '1';
  }

  return {
    useExpoGo,
    port,
    env,
    args: ['start', useExpoGo ? '--go' : '--dev-client', ...args],
    hasExplicitHost: args.includes('--localhost') || args.includes('--lan') || useTunnel
      || hostIndex >= 0 || args.some((arg) => arg.startsWith('--host=')),
  };
}

// Resolves final host type (`tunnel`, `lan`, or `localhost`) and selects the laptop's Wi-Fi IPv4 address when needed.
function selectConnectionOptions(startOptions, usbDeviceAvailable, interfaces) {
  // Step 1: Respect any explicit host flag first; otherwise prefer USB `localhost` when a phone is attached, else `lan`.
  const args = startOptions.args;
  const hostIndex = args.indexOf('--host');
  const inlineHost = args.find((arg) => arg.startsWith('--host='));
  const hostType = args.includes('--tunnel') || args.some((arg) => arg.startsWith('--tunnel=')) ? 'tunnel'
    : args.includes('--lan') ? 'lan'
    : args.includes('--localhost') ? 'localhost'
    : inlineHost ? inlineHost.slice(7)
    : hostIndex >= 0 ? args[hostIndex + 1]
    : usbDeviceAvailable ? 'localhost' : 'lan';

  // Step 2: In LAN mode, pick the unique non-link-local Wi-Fi IPv4 address so VPN/Ethernet adapters do not hijack the QR code.
  const env = { ...startOptions.env };
  if (hostType === 'lan' && !env.REACT_NATIVE_PACKAGER_HOSTNAME) {
    // On laptops with Ethernet/VPN adapters, advertise the Wi-Fi address used
    // by the phone. Leave Expo's selection alone if there is no unique one.
    const wifiAddresses = Object.entries(interfaces).flatMap(([name, addresses]) =>
      /wi[\s-]?fi|wireless|wlan/i.test(name)
        ? (addresses || []).filter((address) => address.family === 'IPv4'
          && !address.internal && !address.address.startsWith('169.254.'))
          .map((address) => address.address)
        : []);
    if (wifiAddresses.length === 1) env.REACT_NATIVE_PACKAGER_HOSTNAME = wifiAddresses[0];
  }
  return { hostType, hostArg: startOptions.hasExplicitHost ? null : `--${hostType}`, env };
}

module.exports = {
  createExpoStartOptions,
  selectConnectionOptions,
  normalizeSingleDashLongFlag,
  normalizeStartArgs,
};
