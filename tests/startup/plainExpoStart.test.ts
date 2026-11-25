// ============================================================================
// FILE: tests/startup/plainExpoStart.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `scripts/android/plainExpoStart.js` (`getPlainExpoStartArgs`,
//   `configureExpoGoStartEnvironment`) and `scripts/patch-expo-start.js`
//   (`patchExpoCli`).
//
//   Verifies how running a plain `npx expo start` command inside this project
//   is intercepted and routed to the custom Expo Go launcher so developers
//   always get the right `exposdk:<version>` runtime and a working terminal QR:
//     1. Sets `RTX5_FORCE_RUNTIME_VERSION = 'exposdk:<version>'` when `expo start`
//        is explicitly invoked with `--go` or `-g`.
//     2. Never touches environment variables for EAS builds, exports, `prebuild`,
//        `--dev-client`, `--web`, or commands run in other project directories.
//     3. Translates bare `npx expo start` into `['--go', '--lan', ...]` (while
//        preserving explicit `--tunnel` / `--lan` / `--host` flags and expanding
//        short flags like `-p`, `-m`, `-a`).
//     4. Returns `null` when an explicit runtime/platform flag (`--go`, `--dev-client`,
//        `--web`, `--ios`, `--help`) is already present so the spawned child
//        `expo` CLI process does not recurse infinitely.
//     5. Verifies `patchExpoCli` patches `expo/bin/cli` idempotently while
//        preserving its `#!/usr/bin/env node` shebang and fallback.
//
//   NOTE ON UI vs. LOGIC:
//     This file tests CLI argument routing and postinstall patching logic; it
//     does not directly render or mutate mobile UI components.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test tests/startup/plainExpoStart.test.ts
// ============================================================================

// Strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Path resolver for computing the project root and parent directory paths.
import path from 'node:path';

// Node's built-in test runner.
import test from 'node:test';

// Load the plain `expo start` argument router and environment configurator under test.
const { getPlainExpoStartArgs, configureExpoGoStartEnvironment } = require('../../scripts/android/plainExpoStart');

// Load the postinstall `expo/bin/cli` source patcher under test.
const { patchExpoCli } = require('../../scripts/patch-expo-start');

// Resolve the root directory of the mobile app workspace.
const projectRoot = path.resolve(__dirname, '../..');

// TEST 1: Running `expo start --go` or `expo start -g` sets `RTX5_FORCE_RUNTIME_VERSION` unless already set.
test('explicit Expo Go startup uses the SDK runtime without native fingerprint computation', () => {
  // Check both long (`--go`) and short (`-g`) Expo Go flags.
  for (const flag of ['--go', '-g']) {
    const env: Record<string, string> = {};
    configureExpoGoStartEnvironment(['start', flag, '--tunnel'], projectRoot, projectRoot, env, '54.0.0');
    assert.equal(env.RTX5_FORCE_RUNTIME_VERSION, 'exposdk:54.0.0');
  }

  // Verify a caller-supplied `RTX5_FORCE_RUNTIME_VERSION` is not overwritten.
  const overridden = { RTX5_FORCE_RUNTIME_VERSION: 'explicit-runtime' };
  configureExpoGoStartEnvironment(['start', '--go'], projectRoot, projectRoot, overridden, '54.0.0');
  assert.equal(overridden.RTX5_FORCE_RUNTIME_VERSION, 'explicit-runtime');
});

// TEST 2: `configureExpoGoStartEnvironment` leaves builds, exports, web/dev-client modes, and other projects untouched.
test('Expo Go startup override never affects builds, updates, native clients or other projects', () => {
  // Non-Expo-Go start modes and non-start commands must not mutate `env`.
  for (const args of [['export', '--go'], ['start', '--dev-client'], ['start', '--web'], ['prebuild'], ['start']]) {
    const env = {};
    configureExpoGoStartEnvironment(args, projectRoot, projectRoot, env, '54.0.0');
    assert.deepEqual(env, {});
  }

  // Running `expo start --go` from a different working directory (`path.dirname(projectRoot)`) must not mutate `env`.
  const env = {};
  configureExpoGoStartEnvironment(['start', '--go'], path.dirname(projectRoot), projectRoot, env, '54.0.0');
  assert.deepEqual(env, {});
});

// TEST 3: Plain `npx expo start` defaults to `['--go', '--lan']`, preserves explicit host modes, and normalizes short flags.
test('plain npx expo start shows an Expo Go LAN QR and preserves explicit hosts', () => {
  // Bare `expo start` adds `--go` and `--lan`.
  assert.deepEqual(getPlainExpoStartArgs(['start'], projectRoot, projectRoot), ['--go', '--lan']);

  // Extra options like `--clear --port 8082` are forwarded after `--go --lan`.
  assert.deepEqual(getPlainExpoStartArgs(['start', '--clear', '--port', '8082'], projectRoot, projectRoot),
    ['--go', '--lan', '--clear', '--port', '8082']);

  // Explicit `--tunnel` is preserved without injecting `--lan`.
  assert.deepEqual(getPlainExpoStartArgs(['start', '--tunnel'], projectRoot, projectRoot), ['--go', '--tunnel']);

  // Explicit `--lan` is preserved without duplicating `--lan`.
  assert.deepEqual(getPlainExpoStartArgs(['start', '--lan'], projectRoot, projectRoot), ['--go', '--lan']);

  // Short aliases (`-p`, `-m`, `-a`) are expanded to `--port`, `--host`, and `--android`.
  assert.deepEqual(getPlainExpoStartArgs(['start', '-p', '8082', '-m', 'localhost', '-a'], projectRoot, projectRoot),
    ['--go', '--port', '8082', '--host', 'localhost', '--android']);

  // PowerShell-style single-dash long flags (`-tunnel`, `-lan`, `-clear`, `-port`, `-tunnel=ngrok`) normalize to `--...`.
  assert.deepEqual(getPlainExpoStartArgs(['start', '-tunnel'], projectRoot, projectRoot), ['--go', '--tunnel']);
  assert.deepEqual(getPlainExpoStartArgs(['start', '-tunnel', 'ngrok'], projectRoot, projectRoot), ['--go', '--tunnel', 'ngrok']);
  assert.deepEqual(getPlainExpoStartArgs(['start', '-tunnel=expo', '-clear'], projectRoot, projectRoot), ['--go', '--tunnel=expo', '--clear']);
  assert.deepEqual(getPlainExpoStartArgs(['start', '-lan', '-port', '8082'], projectRoot, projectRoot), ['--go', '--lan', '--port', '8082']);
});

// TEST 4: If a runtime, platform, or help flag is already passed, return `null` so normal Expo CLI handles it (preventing recursion).
test('explicit runtimes prevent recursive launches and preserve native development', () => {
  for (const flag of ['--go', '-g', '--dev-client', '-d', '--web', '-w', '--ios', '-i', '--help', '-h']) {
    assert.equal(getPlainExpoStartArgs(['start', flag], projectRoot, projectRoot), null);
  }
});

// TEST 5: Non-`start` subcommands, other working directories, and positional project paths return `null`.
test('builds, exports, updates, other projects and positional paths never route to USB', () => {
  // Subcommands like `export`, `prebuild`, `run:android`, and `config` must bypass custom routing.
  for (const command of ['export', 'prebuild', 'run:android', 'config']) {
    assert.equal(getPlainExpoStartArgs([command], projectRoot, projectRoot), null);
  }

  // Running from outside `projectRoot` returns `null`.
  assert.equal(getPlainExpoStartArgs(['start'], path.dirname(projectRoot), projectRoot), null);

  // Passing a positional directory argument (`../another-project`) returns `null`.
  assert.equal(getPlainExpoStartArgs(['start', '../another-project'], projectRoot, projectRoot), null);
});

// TEST 6: `patchExpoCli` injects the startup hook once, preserves the shebang and `@expo/cli` fallback, and rejects unknown files.
test('CLI entry patch applies once and preserves its shebang and fallback', () => {
  // Minimal unpatched `expo/bin/cli` file content.
  const source = "#!/usr/bin/env node\nrequire('@expo/cli');\n";
  const patched = patchExpoCli(source);

  // Shebang must remain on line 1.
  assert.ok(patched.startsWith('#!/usr/bin/env node\n'));

  // Must call `routePlainExpoStart(rtx5ProjectRoot)`.
  assert.match(patched, /routePlainExpoStart\(rtx5ProjectRoot\)/);

  // Must keep `require('@expo/cli');` as the fallback when `routePlainExpoStart` returns `false`.
  assert.ok(patched.includes("require('@expo/cli');"));

  // Applying `patchExpoCli` a second time must be a no-op (idempotent).
  assert.equal(patchExpoCli(patched), patched);

  // Unexpected CLI source without `require('@expo/cli');` must throw a descriptive error.
  assert.throws(() => patchExpoCli('unknown CLI shape'), /entry changed/);
});

