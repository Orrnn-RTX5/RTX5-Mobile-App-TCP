#!/usr/bin/env node

/**
 * FILE: scripts/ota/check-eas-env.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Preflight gate that queries Expo Application Services (`eas env:list`) for
 *   the chosen remote environment (`preview`, `staging`, or `production`) and
 *   confirms two things before any OTA update is published:
 *     1. All required `EXPO_PUBLIC_*` variables exist in that EAS environment
 *        (so charts, API URLs, legal links, and SL/TP capabilities do not break
 *        on user phones).
 *     2. The public guest demo account contract values match our expected
 *        `yo4x` / local bridge configuration exactly.
 *
 * HOW TO RUN IT:
 *   npm run ota:check-env -- production
 *   (Also runs automatically inside `scripts/eas-update.js` before publishing.)
 *
 * KEY ENVIRONMENT VARIABLES READ:
 *   - `EAS_ENVIRONMENT` / `EXPO_PUBLIC_APP_ENV`: fallback environment name if
 *     not passed on the command line.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Step 1: Load the pinned EAS CLI toolchain path and validate the requested environment name.
const toolchainPath = path.resolve(__dirname, '..', '..', '..', 'WORKSPACE_TOOLCHAIN.json');
const toolchain = JSON.parse(fs.readFileSync(toolchainPath, 'utf8'));
const repositoryRoot = path.dirname(toolchainPath);
const toolRoot = path.join(repositoryRoot, toolchain.jsToolchainDirectory);
const easPackagePath = path.join(toolRoot, 'node_modules', 'eas-cli', 'package.json');
const environment = process.argv[2] || process.env.EAS_ENVIRONMENT || process.env.EXPO_PUBLIC_APP_ENV || '';
const allowed = new Set(['preview', 'staging', 'production']);

if (!allowed.has(environment)) {
  console.error('Usage: node ./scripts/ota/check-eas-env.js <preview|staging|production>');
  process.exit(1);
}

// Complete list of `EXPO_PUBLIC_*` environment variables that must be defined in EAS for OTA builds.
const requiredNames = [
  'EXPO_PUBLIC_APP_ENV',
  'EXPO_PUBLIC_API_BASE_URL',
  'EXPO_PUBLIC_BROKER_DIRECTORY_BASE_URL',
  'EXPO_PUBLIC_DEMO_API_BASE_URL',
  'EXPO_PUBLIC_ORRNN_DEMO_BROKER_ID',
  'EXPO_PUBLIC_ORRNN_DEMO_INITIAL_BALANCE',
  'EXPO_PUBLIC_ORRNN_DEMO_ORIGIN_BROKER',
  'EXPO_PUBLIC_TERMS_URL',
  'EXPO_PUBLIC_PRIVACY_POLICY_URL',
  // Chart candle history after login — without these, OTA builds fail closed
  // ("Candle history contract is unconfigured") even when local .env is correct.
  'EXPO_PUBLIC_CANDLE_HISTORY_PATH',
  'EXPO_PUBLIC_CANDLE_HISTORY_QUERY_STYLE',
  // Broker-scoped SL/TP must never silently return to the locked default in an
  // OTA bundle just because the selected remote EAS environment omitted it.
  'EXPO_PUBLIC_BROKER_SLTP_CAPABILITIES',
];

// Step 2: Confirm the pinned `eas-cli` package exists and matches `WORKSPACE_TOOLCHAIN.json`.
if (!fs.existsSync(easPackagePath)) {
  console.error('The locked RTX5 JavaScript tools are missing. Run SETUP_NEW_WINDOWS_MACHINE.ps1.');
  process.exit(1);
}

const installedVersion = JSON.parse(fs.readFileSync(easPackagePath, 'utf8')).version;
if (installedVersion !== toolchain.easCli) {
  console.error('The installed EAS CLI differs from WORKSPACE_TOOLCHAIN.json.');
  process.exit(1);
}

// Step 3: Fetch the configured variables for this environment from EAS (`eas env:list`).
const easCliPath = require.resolve('eas-cli/bin/run', { paths: [toolRoot] });
const result = spawnSync(
  process.execPath,
  [easCliPath, 'env:list', '--environment', environment],
  {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

if (result.status !== 0) {
  process.stderr.write(result.stderr || result.stdout);
  process.exit(result.status || 1);
}

// Step 4: Parse `KEY=VALUE` lines from EAS output and abort (exit 2) if any required key is missing.
const output = result.stdout || '';
const configured = new Map();
for (const line of output.split(/\r?\n/)) {
  const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (match) {
    configured.set(match[1], match[2].trim());
  }
}

const missing = requiredNames.filter((name) => !configured.has(name));

// Diagnostic only (never aborts an OTA check and never prints secret values):
// native production builds need SENTRY_AUTH_TOKEN in the EAS environment so the
// Sentry build plugin can upload iOS dSYMs (Build #44) and Android .sym files
// (Build #103). Without it those uploads silently fail and native crashes on
// the new binaries cannot be symbolicated.
if (environment === 'production' && !configured.has('SENTRY_AUTH_TOKEN')) {
  console.warn('[OTA env] warning: SENTRY_AUTH_TOKEN is missing from the EAS production environment. Native build symbol uploads (iOS dSYMs / Android .sym files) will silently fail without it; set it as a secret EAS production env var before the next native build. OTA publishing is not blocked.');
}
if (missing.length > 0) {
  console.error(`[OTA env] ${environment} EAS environment is missing required public variables:`);
  missing.forEach((name) => console.error(`- ${name}`));
  console.error('Do not publish OTA for this channel until the EAS environment matches the app config.');
  process.exit(2);
}

// Step 5: Verify the public demo contract values match expected defaults; abort (exit 3) on any drift.
const requiredDemoContract = new Map([
  ['EXPO_PUBLIC_DEMO_API_BASE_URL', 'http://127.0.0.1:18404/api/v1'],
  ['EXPO_PUBLIC_ORRNN_DEMO_BROKER_ID', 'yo4x'],
  ['EXPO_PUBLIC_ORRNN_DEMO_INITIAL_BALANCE', '10000'],
  ['EXPO_PUBLIC_ORRNN_DEMO_ORIGIN_BROKER', 'yo4x-mobile'],
]);
const mismatchedDemoContract = [...requiredDemoContract.entries()].filter(
  ([name, expected]) => configured.get(name) !== expected,
);
if (mismatchedDemoContract.length > 0) {
  console.error(`[OTA env] ${environment} EAS environment has an invalid public demo contract:`);
  mismatchedDemoContract.forEach(([name, expected]) => {
    console.error(`- ${name} must equal ${expected}`);
  });
  console.error('Do not publish OTA for this channel until the EAS demo contract is corrected.');
  process.exit(3);
}

console.log(`[OTA env] ${environment} contains required public env names: ${requiredNames.join(', ')}`);
