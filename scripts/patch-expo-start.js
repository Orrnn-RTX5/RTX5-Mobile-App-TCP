/**
 * FILE: scripts/patch-expo-start.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Postinstall patch that performs two tasks:
 *     1. Injects a tiny startup hook into `node_modules/expo/bin/cli` so a
 *        plain `npx expo start` inside this project automatically routes through
 *        `scripts/android/plainExpoStart.js` (giving developers the right Expo
 *        Go SDK runtime and a reliable terminal QR code), while leaving other
 *        Expo commands untouched.
 *     2. On Linux EAS Build / CI machines, aligns Gradle build settings
 *        (arm64-v8a,armeabi-v7a default with RTX5_ANDROID_ARCHITECTURES
 *        override, modern unextracted native libs, and R8 minification +
 *        resource shrinking enabled) in `~/.gradle/gradle.properties` and
 *        `android/gradle.properties` without serializing or starving Gradle.
 *
 * HOW TO RUN IT / WHEN IT RUNS:
 *   - Automatically runs after `npm install` via `package.json` `postinstall`.
 *   - Manually via: node scripts/patch-expo-start.js
 *   - `patchExpoCli` is also imported and unit-tested by `tests/startup/plainExpoStart.test.ts`.
 *
 * KEY ENVIRONMENT VARIABLES READ:
 *   - `EAS_BUILD` / `CI`: triggers the Linux Gradle build-memory configuration.
 *   - `GRADLE_USER_HOME`: custom Gradle home directory (defaults to `~/.gradle`).
 */

const fs = require('node:fs');
const path = require('node:path');

// Sentinel marker used to ensure the Expo CLI startup patch is applied only once (idempotent).
const marker = '// RTX5 plain Expo start compatibility';

// Rewrites `expo/bin/cli` source to delegate plain `expo start` to `plainExpoStart.js` with fallback to `@expo/cli`.
function patchExpoCli(source) {
  if (source.includes(marker)) return source;
  const entry = "require('@expo/cli');";
  if (!source.includes(entry)) throw new Error('Expo CLI entry changed; USB startup patch could not be applied.');
  return source.replace(entry, `${marker}
const rtx5ProjectRoot = require('node:path').resolve(__dirname, '../../..');
const rtx5StartHook = require('node:path').join(rtx5ProjectRoot, 'scripts/android/plainExpoStart.js');
if (!require('node:fs').existsSync(rtx5StartHook) || !require(rtx5StartHook).routePlainExpoStart(rtx5ProjectRoot)) {
  require('@expo/cli');
}`);
}

// Run file mutations only when executed directly as a script (not when imported by unit tests).
if (require.main === module) {
  // Step 1: Patch `node_modules/expo/bin/cli` in place if not already patched.
  const projectRoot = path.resolve(__dirname, '..');
  const cli = path.join(path.dirname(require.resolve('expo/package.json', { paths: [projectRoot] })), 'bin/cli');
  const source = fs.readFileSync(cli, 'utf8');
  const patched = patchExpoCli(source);
  if (patched !== source) {
    fs.writeFileSync(cli, patched);
    console.log('[postinstall] Plain npx expo start now uses the project USB launcher.');
  }

  // Step 2: On Linux EAS / CI build workers, enforce lean store ABIs and R8 release shrinking
  // without serializing Gradle or starving JVM heap (R8 needs parallel workers + project heap).
  if (process.platform === 'linux' && (process.env.EAS_BUILD || process.env.CI)) {
    try {
      const os = require('node:os');
      const supportedAbis = new Set(['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86']);
      const rawArchEnv = String(process.env.RTX5_ANDROID_ARCHITECTURES || '').trim();
      const parsedAbis = rawArchEnv
        .split(',')
        .map((s) => s.trim())
        .filter((s) => supportedAbis.has(s));
      const targetArchitectures = parsedAbis.length > 0 ? parsedAbis.join(',') : 'arm64-v8a,armeabi-v7a';

      const gradleOverrides = [
        `reactNativeArchitectures=${targetArchitectures}`,
        'expo.useLegacyPackaging=false',
        'android.enableMinifyInReleaseBuilds=true',
        'android.enableShrinkResourcesInReleaseBuilds=true',
      ];

      // Always write user-level `~/.gradle/gradle.properties` (applies even before `expo prebuild` creates `android/`).
      const gradleUserHome = process.env.GRADLE_USER_HOME || path.join(os.homedir(), '.gradle');
      fs.mkdirSync(gradleUserHome, { recursive: true });
      const userPropsPath = path.join(gradleUserHome, 'gradle.properties');
      fs.writeFileSync(userPropsPath, gradleOverrides.join('\n') + '\n', 'utf8');

      // If `android/gradle.properties` already exists, update its matching keys directly as well.
      const androidPropsPath = path.join(projectRoot, 'android', 'gradle.properties');
      if (fs.existsSync(androidPropsPath)) {
        let androidProps = fs.readFileSync(androidPropsPath, 'utf8');
        androidProps = androidProps
          .replace(/^reactNativeArchitectures=.*$/gm, `reactNativeArchitectures=${targetArchitectures}`)
          .replace(/^expo\.useLegacyPackaging=.*$/gm, 'expo.useLegacyPackaging=false')
          .replace(/^android\.enableMinifyInReleaseBuilds=.*$/gm, 'android.enableMinifyInReleaseBuilds=true')
          .replace(/^android\.enableShrinkResourcesInReleaseBuilds=.*$/gm, 'android.enableShrinkResourcesInReleaseBuilds=true');
        fs.writeFileSync(androidPropsPath, androidProps, 'utf8');
        console.log(`[postinstall] Patched android/gradle.properties for EAS build (ABIs=${targetArchitectures}, R8 minify+shrink enabled).`);
      } else {
        console.log(`[postinstall] Configured ~/.gradle/gradle.properties for EAS Linux build (ABIs=${targetArchitectures}, R8 minify+shrink enabled).`);
      }
    } catch (err) {
      console.warn('[postinstall] Could not configure Gradle properties:', err.message);
    }
  }
}

module.exports = { patchExpoCli };
