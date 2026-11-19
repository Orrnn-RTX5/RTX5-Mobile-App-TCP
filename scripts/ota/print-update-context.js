#!/usr/bin/env node

/**
 * FILE: scripts/ota/print-update-context.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Prints a clean release-context summary right before an OTA update is
 *   published: target channel, git commit SHA, whether uncommitted changes
 *   exist, `app.json` version and `expo-updates` settings, and the resolved
 *   Android and iOS runtime version fingerprints.
 *   This gives release engineers an audit trail proving which app binaries will
 *   receive the OTA bundle.
 *
 * HOW TO RUN IT:
 *   npm run ota:context -- --channel production
 *   (Also runs automatically inside `scripts/eas-update.js`.)
 *
 * KEY CLI FLAGS & ENVIRONMENT VARIABLES:
 *   - `--channel <name>` (or first positional arg, or `EXPO_PUBLIC_APP_ENV`): target channel label.
 *   - `RTX5_FORCE_RUNTIME_VERSION`: shown in output if set so accidental overrides stand out.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

// Step 1: Parse the channel name from `--channel`, positional arg 0, or `EXPO_PUBLIC_APP_ENV`.
const args = process.argv.slice(2);

// Reads the argument immediately after a named CLI flag (e.g. `--channel production`).
const getArgValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : '';
};

const channel = getArgValue('--channel') || args[0] || process.env.EXPO_PUBLIC_APP_ENV || 'unknown';

// Runs a CLI command synchronously and returns its trimmed stdout.
const run = (command, commandArgs) =>
  execFileSync(command, commandArgs, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

// Same as `run`, but swallows errors and returns an empty string for non-critical metadata lookups.
const safeRun = (command, commandArgs) => {
  try {
    return run(command, commandArgs);
  } catch {
    return '';
  }
};

// Step 2: Gather git revision state and `app.json` metadata.
const expoUpdatesCliPath = require.resolve('expo-updates/bin/cli.js');

const gitSha = safeRun('git', ['rev-parse', '--short=12', 'HEAD']);
const gitDirty = Boolean(safeRun('git', ['status', '--short']));
const appJson = JSON.parse(fs.readFileSync('app.json', 'utf8')).expo;

// Asks `expo-updates` CLI to compute the exact runtimeVersion fingerprint for `android` or `ios`.
const resolveRuntime = (platform) => {
  let output = '';
  try {
    output = run(process.execPath, [
      expoUpdatesCliPath,
      'runtimeversion:resolve',
      '--platform',
      platform,
    ]);
  } catch {
    output = '';
  }
  if (!output) return 'unresolved';
  try {
    return JSON.parse(output).runtimeVersion || 'unresolved';
  } catch {
    return output;
  }
};

// Step 3: Assemble and print every OTA metadata field line by line.
const context = {
  channel,
  easEnvironment: channel,
  gitSha,
  gitDirty,
  appVersion: appJson.version,
  updatesUrl: appJson.updates?.url ?? null,
  updatesEnabled: appJson.updates?.enabled ?? null,
  checkAutomatically: appJson.updates?.checkAutomatically ?? null,
  runtimePolicy: appJson.runtimeVersion?.policy ?? appJson.runtimeVersion ?? null,
  forcedRuntimeVersion: process.env.RTX5_FORCE_RUNTIME_VERSION || null,
  androidRuntimeVersion: resolveRuntime('android'),
  iosRuntimeVersion: resolveRuntime('ios'),
};

console.log('[OTA context]');
for (const [key, value] of Object.entries(context)) {
  console.log(`${key}: ${value}`);
}
