#!/usr/bin/env node

/**
 * FILE: scripts/ota/check-ota-safety.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Safety guard that checks whether it is safe to deliver the current code
 *   changes via an Over-The-Air (OTA) JavaScript update rather than submitting
 *   a new App Store / Play Store binary build.
 *   It compares git commits and uncommitted files against the commit of the
 *   last released native binary (`--base` or `RTX5_OTA_BASE_REF`) and blocks
 *   publishing (exit code 2) if any native-impacting files changed (such as
 *   `ios/`, `android/`, `package.json`, `app.json`, Gradle/CocoaPods, icons, or
 *   Expo config plugins) or if `RTX5_FORCE_RUNTIME_VERSION` is accidentally set.
 *
 * HOW TO RUN IT:
 *   npm run ota:check-safe -- --base <last-binary-commit-sha>
 *   (Also runs automatically in `scripts/eas-update.js` for production updates.)
 *
 * KEY CLI FLAGS & ENVIRONMENT VARIABLES:
 *   - `--base <ref>` / `-b <ref>` / `RTX5_OTA_BASE_REF`: git commit of the shipped native binary.
 *   - `--allow-missing-base` / `RTX5_ALLOW_MISSING_OTA_BASE=true`: warn and pass if no base commit was provided.
 *   - `RTX5_FORCE_RUNTIME_VERSION`: blocked unless `RTX5_ALLOW_FORCE_RUNTIME_VERSION=true` is explicitly set.
 */

const { execFileSync } = require('node:child_process');

// Step 1: Parse CLI flags and environment overrides.
const args = process.argv.slice(2);

// Reads the argument immediately following a flag name (e.g. `--base abc123`).
const getArgValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : '';
};

const baseRef =
  getArgValue('--base') ||
  getArgValue('-b') ||
  process.env.RTX5_OTA_BASE_REF ||
  '';

const allowMissingBase =
  args.includes('--allow-missing-base') ||
  process.env.RTX5_ALLOW_MISSING_OTA_BASE === 'true';

const allowForcedRuntime =
  process.env.RTX5_ALLOW_FORCE_RUNTIME_VERSION === 'true';

// Runs a git command synchronously and returns trimmed stdout.
const git = (gitArgs) =>
  execFileSync('git', gitArgs, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

// Converts Windows backslashes to forward slashes and strips an outer `rtx5-app/` monorepo prefix.
const normalizeChangedPath = (file) =>
  file
    .replace(/\\/g, '/')
    .replace(/^rtx5-app\//, '');

// Step 2: Refuse forced runtime version overrides unless explicitly approved for an emergency rollback.
if (process.env.RTX5_FORCE_RUNTIME_VERSION && !allowForcedRuntime) {
  console.error('OTA cannot safely deliver this change. A new binary build is required.');
  console.error('Reason: RTX5_FORCE_RUNTIME_VERSION is set. Do not force a fingerprint runtime unless this is an explicitly approved emergency rollback.');
  process.exit(2);
}

// Step 3: Require and verify the base binary git commit so we know what native code users already have installed.
if (!baseRef) {
  if (allowMissingBase) {
    console.warn('[OTA safety] No base binary commit was provided; native-change comparison skipped.');
    process.exit(0);
  }
  console.error('Missing last binary commit. Set RTX5_OTA_BASE_REF or pass --base <commit> before publishing OTA.');
  process.exit(2);
}

try {
  git(['rev-parse', '--verify', `${baseRef}^{commit}`]);
} catch {
  console.error(`Cannot resolve OTA base commit: ${baseRef}`);
  process.exit(2);
}

// Step 4: Collect all committed changes since `baseRef` plus any uncommitted/untracked working-tree files.
const changed = new Set();
git(['diff', '--name-only', baseRef, 'HEAD', '--', '.'])
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter(Boolean)
  .forEach((file) => changed.add(normalizeChangedPath(file)));

git(['status', '--porcelain', '--', '.'])
  .split(/\r?\n/)
  .map((line) => line.trimEnd())
  .filter(Boolean)
  .forEach((line) => {
    const rawPath = line.slice(3).trim();
    // For renamed files (`old -> new`), check the destination path.
    const path = rawPath.includes(' -> ') ? rawPath.split(' -> ').pop() : rawPath;
    if (path) {
      changed.add(normalizeChangedPath(path));
    }
  });

// Step 5: Match every changed file against patterns that affect native binaries, dependencies, or bundler config.
const nativeImpactPatterns = [
  /^ios\//,
  /^android\//,
  /^native\//,
  /^app\.json$/,
  /^app\.config\.(js|ts|mjs|cjs)$/,
  /^fingerprint\.config\.(js|ts|mjs|cjs)$/,
  /^eas\.json$/,
  /^package\.json$/,
  /^package-lock\.json$/,
  /^yarn\.lock$/,
  /^pnpm-lock\.yaml$/,
  /^bun\.lockb$/,
  /^Podfile(\.lock)?$/,
  /^Gemfile(\.lock)?$/,
  /^gradle\.properties$/,
  /^settings\.gradle/,
  /^build\.gradle/,
  /^google-services\.json$/,
  /^GoogleService-Info\.plist$/,
  /^with[A-Z].*\.js$/,
  /^patch-.*\.js$/,
  /^plugins?\//,
  /^assets\/(adaptive-icon|android-icon|android-adaptive-foreground|icon|splash)/,
  /^\.easignore$/,
  /^metro\.config\./,
  /^babel\.config\./,
];

const unsafeFiles = Array.from(changed)
  .filter((file) => nativeImpactPatterns.some((pattern) => pattern.test(file)))
  .sort();

// Abort if any native-impacting file changed; otherwise report success.
if (unsafeFiles.length > 0) {
  console.error('OTA cannot safely deliver this change. A new binary build is required.');
  console.error('Native-impacting files changed since the base binary commit:');
  unsafeFiles.forEach((file) => console.error(`- ${file}`));
  process.exit(2);
}

console.log(`[OTA safety] Passed. ${changed.size} changed file(s), 0 native-impacting files since ${baseRef}.`);
