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
 *     2. On Linux EAS Build / CI machines, writes memory-safe Gradle settings
 *        (arm64-v8a only, sequential workers, tuned JVM heap, R8 skipped) to
 *        `~/.gradle/gradle.properties` and `android/gradle.properties` so cloud
 *        Android builds do not run out of memory or stall.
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

  // Step 2: On Linux EAS / CI build workers, write memory-bounded Gradle flags to prevent OOM build crashes.
  if (process.platform === 'linux' && (process.env.EAS_BUILD || process.env.CI)) {
    try {
      const os = require('node:os');
      const gradleOverrides = [
        'org.gradle.parallel=false',
        'org.gradle.workers.max=2',
        'org.gradle.jvmargs=-Xmx2560m -XX:MaxMetaspaceSize=512m -XX:+UseG1GC -XX:+UseStringDeduplication -Dfile.encoding=UTF-8',
        'kotlin.daemon.jvmargs=-Xmx1024m -XX:MaxMetaspaceSize=384m',
        'reactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64',
        'expo.useLegacyPackaging=false',
        'android.enableMinifyInReleaseBuilds=false',
        'android.enableShrinkResourcesInReleaseBuilds=false',
      ];

      // Always write user-level `~/.gradle/gradle.properties` (applies even before `expo prebuild` creates `android/`).
      const gradleUserHome = process.env.GRADLE_USER_HOME || path.join(os.homedir(), '.gradle');
      fs.mkdirSync(gradleUserHome, { recursive: true });
      const userPropsPath = path.join(gradleUserHome, 'gradle.properties');
      fs.writeFileSync(userPropsPath, gradleOverrides.join('\n') + '\n', 'utf8');

      // If `android/gradle.properties` already exists, update its conflicting keys directly as well.
      const androidPropsPath = path.join(projectRoot, 'android', 'gradle.properties');
      if (fs.existsSync(androidPropsPath)) {
        let androidProps = fs.readFileSync(androidPropsPath, 'utf8');
        androidProps = androidProps
          .replace(/^org\.gradle\.jvmargs=.*$/gm, 'org.gradle.jvmargs=-Xmx2560m -XX:MaxMetaspaceSize=512m -XX:+UseG1GC -XX:+UseStringDeduplication -Dfile.encoding=UTF-8')
          .replace(/^org\.gradle\.parallel=.*$/gm, 'org.gradle.parallel=false')
          .replace(/^reactNativeArchitectures=.*$/gm, 'reactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64')
          .replace(/^expo\.useLegacyPackaging=.*$/gm, 'expo.useLegacyPackaging=false')
          .replace(/^android\.enableMinifyInReleaseBuilds=.*$/gm, 'android.enableMinifyInReleaseBuilds=false')
          .replace(/^android\.enableShrinkResourcesInReleaseBuilds=.*$/gm, 'android.enableShrinkResourcesInReleaseBuilds=false');
        androidProps += '\n' + gradleOverrides.join('\n') + '\n';
        fs.writeFileSync(androidPropsPath, androidProps, 'utf8');
        console.log('[postinstall] Patched android/gradle.properties for EAS Play Store AAB build (4 ABIs, 16KB page aligned, sequential).');
      } else {
        console.log('[postinstall] Configured ~/.gradle/gradle.properties for EAS Linux build.');
      }
    } catch (err) {
      console.warn('[postinstall] Could not configure Gradle properties:', err.message);
    }
  }
}

module.exports = { patchExpoCli };
