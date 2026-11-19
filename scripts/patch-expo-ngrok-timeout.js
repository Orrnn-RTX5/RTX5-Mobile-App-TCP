/**
 * FILE: scripts/patch-expo-ngrok-timeout.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Postinstall patch that raises Expo CLI's ngrok tunnel startup timeout from
 *   10 seconds to 60 seconds inside `node_modules/@expo/cli/.../AsyncNgrok.js`.
 *   Slow corporate or mobile networks often need more than 10 seconds to bring
 *   up an ngrok tunnel, so extending the timeout prevents false tunnel failures
 *   during `npm start`.
 *
 * HOW TO RUN IT / WHEN IT RUNS:
 *   - Automatically runs after `npm install` via `package.json` `postinstall`.
 *   - Manually via: node scripts/patch-expo-ngrok-timeout.js
 */

const fs = require('fs');
const path = require('path');

// Step 1: Locate Expo CLI's `AsyncNgrok.js` whether `@expo/cli` is nested under `expo/` or hoisted at top level.
const projectRoot = path.join(__dirname, '..');
const candidates = [
  path.join(
    projectRoot,
    'node_modules',
    'expo',
    'node_modules',
    '@expo',
    'cli',
    'build',
    'src',
    'start',
    'server',
    'AsyncNgrok.js',
  ),
  path.join(
    projectRoot,
    'node_modules',
    '@expo',
    'cli',
    'build',
    'src',
    'start',
    'server',
    'AsyncNgrok.js',
  ),
];

const ngrokServerPath = candidates.find((candidate) => fs.existsSync(candidate));

if (!ngrokServerPath) {
  console.warn('[postinstall] Expo CLI ngrok server not found; skipping tunnel timeout patch.');
  process.exit(0);
}

// Step 2: Check whether the 60-second patch is already applied (idempotent) or if Expo changed the line.
const source = fs.readFileSync(ngrokServerPath, 'utf8');
const before = 'const TUNNEL_TIMEOUT = 10 * 1000;';
const after = 'const TUNNEL_TIMEOUT = 60 * 1000;';

if (source.includes(after)) {
  process.exit(0);
}

if (!source.includes(before)) {
  console.warn('[postinstall] Expo CLI tunnel timeout shape changed; patch not applied.');
  process.exit(0);
}

// Step 3: Replace the 10-second constant with 60 seconds and save the file.
fs.writeFileSync(ngrokServerPath, source.replace(before, after));
console.log('[postinstall] Extended Expo ngrok tunnel timeout to 60 seconds.');
